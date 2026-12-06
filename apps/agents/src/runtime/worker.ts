import WebSocket from "ws";
import type {
  AgentManifest,
  AgentToHubWsMessage,
  HubToAgentWsMessage,
} from "@nki/protocol";
import { runAgentTurn } from "../engine/gemini-runner.js";
import { loadAllAgentDefinitions } from "../engine/registry.js";
import type { AgentDefinition } from "../engine/types.js";

export interface AgentsWorkerOptions {
  hubWsUrl: string;
  hubSecret: string;
  workerName?: string;
  autoReconnect?: boolean;
}

export class NkiAgentsWorker {
  private ws: WebSocket | null = null;
  private agents = new Map<string, AgentDefinition>();
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: AgentsWorkerOptions) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.agents = await loadAllAgentDefinitions();
    this.connect();
  }

  private connect(): void {
    if (this.stopped) return;

    const ws = new WebSocket(this.options.hubWsUrl);
    this.ws = ws;

    ws.on("open", () => {
      const manifests: AgentManifest[] = [...this.agents.values()];
      this.send({
        type: "agent:register",
        secret: this.options.hubSecret,
        workerName: this.options.workerName ?? "nki-primary-workforce",
        agents: manifests,
      });
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as HubToAgentWsMessage;
        void this.handleHubMessage(msg);
      } catch (err) {
        console.error("[NKI-AGENTS] Lỗi phân tích gói tin từ Hub:", err);
      }
    });

    ws.on("close", () => {
      if (!this.stopped && (this.options.autoReconnect ?? true)) {
        this.reconnectTimer = setTimeout(() => this.connect(), 2000);
      }
    });

    ws.on("error", (err) => {
      if (!this.stopped) {
        console.warn(
          `[NKI-AGENTS] Đang chờ kết nối NKI Corp Hub (${this.options.hubWsUrl}): ${err.message}`,
        );
      }
    });
  }

  private send(msg: AgentToHubWsMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private async handleHubMessage(msg: HubToAgentWsMessage): Promise<void> {
    switch (msg.type) {
      case "hub:registered": {
        for (const uiAgent of msg.uiManagedAgents ?? []) {
          this.agents.set(uiAgent.slug, {
            ...uiAgent,
            systemPrompt:
              uiAgent.systemPrompt ||
              `Bạn là ${uiAgent.name} (${uiAgent.title}) thuộc NKI Corp.`,
          });
        }
        console.log(
          `✅ Đã kết nối vào NKI Corp Hub! ${msg.acceptedAgents.length} Agents trực tuyến: ${msg.acceptedAgents.join(", ")}`,
        );
        break;
      }

      case "hub:sync_agent": {
        if (msg.action === "delete") {
          this.agents.delete(msg.agentSlug);
          console.log(`[NKI-AGENTS] Đã gỡ Agent '${msg.agentSlug}' khỏi bộ nhớ.`);
        } else if (msg.agent) {
          this.agents.set(msg.agent.slug, {
            ...msg.agent,
            systemPrompt:
              msg.agent.systemPrompt ||
              `Bạn là ${msg.agent.name} (${msg.agent.title}) thuộc NKI Corp.`,
          });
          console.log(
            `[NKI-AGENTS] ⚡ Đã nạp nóng Agent '${msg.agent.slug}' từ Web UI!`,
          );
        }
        break;
      }

      case "hub:ping": {
        this.send({ type: "agent:pong", timestamp: new Date().toISOString() });
        break;
      }

      case "hub:dispatch_task": {
        const {
          agentConfig,
          task,
          messages,
          resolvedApprovals,
          kpis,
          dataSources,
        } = msg;

        const baseAgent = this.agents.get(task.assignedAgentSlug);
        const effectiveAgent: AgentDefinition | undefined = agentConfig
          ? {
              ...agentConfig,
              systemPrompt:
                agentConfig.systemPrompt ||
                baseAgent?.systemPrompt ||
                `Bạn là ${agentConfig.name} (${agentConfig.title}) thuộc NKI Corp.`,
            }
          : baseAgent;

        if (!effectiveAgent) {
          this.send({
            type: "task:failed",
            taskId: task.id,
            agentSlug: task.assignedAgentSlug,
            error: `Agent '${task.assignedAgentSlug}' chưa được đăng ký trong Worker.`,
          });
          return;
        }

        this.send({
          type: "task:started",
          taskId: task.id,
          agentSlug: effectiveAgent.slug,
        });

        try {
          const output = await runAgentTurn({
            agent: effectiveAgent,
            task,
            messages,
            resolvedApprovals,
            kpis,
            dataSources: dataSources ?? [],
            onDelta: (delta) => {
              this.send({
                type: "task:delta",
                taskId: task.id,
                agentSlug: effectiveAgent.slug,
                delta,
              });
            },
            onToolEvent: (phase, toolName, payload) => {
              this.send({
                type: "task:tool_event",
                taskId: task.id,
                agentSlug: effectiveAgent.slug,
                phase,
                toolName,
                payload,
              });
            },
            onRequestApproval: (approvalReq) => {
              this.send({
                type: "task:request_approval",
                taskId: task.id,
                agentSlug: effectiveAgent.slug,
                ...approvalReq,
              });
            },
            onDelegateSubtask: (subtaskReq) => {
              this.send({
                type: "task:delegate",
                parentTaskId: task.id,
                fromAgentSlug: effectiveAgent.slug,
                ...subtaskReq,
              });
            },
          });

          this.send({
            type: "task:completed",
            taskId: task.id,
            agentSlug: effectiveAgent.slug,
            output: output.text,
            tokensUsed: output.tokensUsed,
          });
        } catch (err) {
          this.send({
            type: "task:failed",
            taskId: task.id,
            agentSlug: effectiveAgent.slug,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        break;
      }
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
