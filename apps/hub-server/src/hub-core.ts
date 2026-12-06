import cron from "node-cron";
import type { WebSocket } from "ws";
import type {
  AgentToHubWsMessage,
  CreateRoutineInput,
  CreateTaskInput,
  HubOverviewSnapshot,
  HubToAgentWsMessage,
  HubUiWsEvent,
  ResolveApprovalInput,
  RoutineRecord,
  TaskRecord,
} from "@nki/protocol";
import { HubDatabase } from "./db/database.js";

interface ConnectedWorker {
  ws: WebSocket;
  workerName: string;
  agentSlugs: Set<string>;
}

export class NkiHubCore {
  private readonly workers = new Map<WebSocket, ConnectedWorker>();
  private readonly uiClients = new Set<WebSocket>();
  private readonly scheduledJobs = new Map<string, cron.ScheduledTask>();
  private shuttingDown = false;

  constructor(
    public readonly db: HubDatabase,
    private readonly hubSecret: string,
  ) {
    this.db.markAgentsOffline();
    this.syncCronSchedules();
  }

  // --------------------------------------------------------------------------
  // Overview & Snapshots
  // --------------------------------------------------------------------------

  getOverview(): HubOverviewSnapshot {
    const agents = this.db.listAgents();
    const tasks = this.db.listTasks(25);
    const pendingApprovals = this.db.listApprovals("pending");

    return {
      serverTime: new Date().toISOString(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      agents,
      kpis: this.db.listKpis(),
      proposals: this.db.listProfitProposals(),
      pendingApprovalsCount: pendingApprovals.length,
      activeTasksCount: tasks.filter(
        (t) => t.status === "queued" || t.status === "running",
      ).length,
      recentTasks: tasks,
    };
  }

  // --------------------------------------------------------------------------
  // UI WebSocket Broadcasting
  // --------------------------------------------------------------------------

  attachUiSocket(ws: WebSocket): void {
    this.uiClients.add(ws);
    ws.on("close", () => {
      this.uiClients.delete(ws);
    });
  }

  broadcastUi(event: HubUiWsEvent): void {
    const raw = JSON.stringify(event);
    for (const client of this.uiClients) {
      if (client.readyState === client.OPEN) {
        client.send(raw);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Agent Worker WebSocket Gateway
  // --------------------------------------------------------------------------

  attachAgentSocket(ws: WebSocket): void {
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as AgentToHubWsMessage;
        this.handleAgentMessage(ws, msg);
      } catch (err) {
        console.error("[NKI-HUB] Lỗi đọc gói tin từ Agent Worker:", err);
      }
    });

    ws.on("close", () => {
      if (this.shuttingDown) return;
      const worker = this.workers.get(ws);
      if (worker) {
        this.workers.delete(ws);
        const remainingOnline = new Set<string>();
        for (const w of this.workers.values()) {
          for (const s of w.agentSlugs) remainingOnline.add(s);
        }
        const toOffline = [...worker.agentSlugs].filter(
          (s) => !remainingOnline.has(s),
        );
        if (toOffline.length > 0) {
          this.db.markAgentsOffline(toOffline);
          this.broadcastUi({
            type: "agents:updated",
            agents: this.db.listAgents(),
          });
        }
      }
    });
  }

  private sendToWorker(ws: WebSocket, msg: HubToAgentWsMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private findWorkerForAgent(agentSlug: string): ConnectedWorker | null {
    for (const worker of this.workers.values()) {
      if (worker.agentSlugs.has(agentSlug) && worker.ws.readyState === worker.ws.OPEN) {
        return worker;
      }
    }
    return null;
  }

  private handleAgentMessage(ws: WebSocket, msg: AgentToHubWsMessage): void {
    switch (msg.type) {
      case "agent:register": {
        if (this.hubSecret && msg.secret !== this.hubSecret) {
          ws.close(4001, "Invalid NKI_HUB_SECRET");
          return;
        }
        const slugs = new Set<string>();
        for (const manifest of msg.agents) {
          this.db.upsertAgentManifest(manifest, true);
          slugs.add(manifest.slug);
        }
        this.workers.set(ws, {
          ws,
          workerName: msg.workerName,
          agentSlugs: slugs,
        });

        this.syncCronSchedules();
        this.sendToWorker(ws, {
          type: "hub:registered",
          acceptedAgents: [...slugs],
          serverTime: new Date().toISOString(),
        });
        this.broadcastUi({
          type: "agents:updated",
          agents: this.db.listAgents(),
        });

        for (const slug of slugs) {
          this.dispatchNextForAgent(slug);
        }
        break;
      }

      case "task:started": {
        this.db.setAgentBusy(msg.agentSlug, msg.taskId);
        const updated = this.db.updateTaskStatus(msg.taskId, "running");
        if (updated) {
          this.broadcastUi({ type: "task:updated", task: updated });
        }
        this.broadcastUi({
          type: "agents:updated",
          agents: this.db.listAgents(),
        });
        break;
      }

      case "task:delta": {
        this.broadcastUi({
          type: "task:delta",
          taskId: msg.taskId,
          agentSlug: msg.agentSlug,
          delta: msg.delta,
        });
        break;
      }

      case "task:tool_event": {
        const agent = this.db.getAgent(msg.agentSlug);
        const label =
          msg.phase === "call"
            ? `Đang gọi công cụ \`${msg.toolName}\``
            : `Kết quả công cụ \`${msg.toolName}\``;
        const toolMsg = this.db.addTaskMessage({
          taskId: msg.taskId,
          role: "tool",
          senderSlug: msg.agentSlug,
          senderName: agent ? `${agent.avatarEmoji} ${agent.name}` : msg.agentSlug,
          content: label,
          toolName: msg.toolName,
          toolPayload: msg.payload,
        });
        this.broadcastUi({ type: "message:created", message: toolMsg });
        break;
      }

      case "task:request_approval": {
        const approval = this.db.createApproval({
          taskId: msg.taskId,
          agentSlug: msg.agentSlug,
          gateCode: msg.gateCode,
          severity: msg.severity,
          title: msg.title,
          summary: msg.summary,
          proposedAction: msg.proposedAction,
          details: msg.details,
        });
        const agent = this.db.getAgent(msg.agentSlug);
        const pauseMsg = this.db.addTaskMessage({
          taskId: msg.taskId,
          role: "system",
          senderSlug: msg.agentSlug,
          senderName: agent ? `${agent.avatarEmoji} ${agent.name}` : msg.agentSlug,
          content: `⏸️ **Tạm dừng chờ Sếp phê duyệt (${msg.gateCode}):** ${msg.title}\n\n- **Tóm tắt:** ${msg.summary}\n- **Hành động đề xuất:** ${msg.proposedAction}`,
        });
        const updatedTask = this.db.updateTaskStatus(
          msg.taskId,
          "awaiting_approval",
          { resultSummary: `Đang chờ duyệt: ${msg.title}` },
        );
        this.db.setAgentBusy(msg.agentSlug, null);

        this.broadcastUi({ type: "approval:updated", approval });
        this.broadcastUi({ type: "message:created", message: pauseMsg });
        if (updatedTask) {
          this.broadcastUi({ type: "task:updated", task: updatedTask });
        }
        this.broadcastUi({
          type: "agents:updated",
          agents: this.db.listAgents(),
        });
        this.dispatchNextForAgent(msg.agentSlug);
        break;
      }

      case "task:delegate": {
        const subTask = this.createAndDispatchTask({
          title: msg.title,
          description: msg.description,
          businessLine: msg.businessLine,
          assignedAgentSlug: msg.toAgentSlug,
          priority: msg.priority ?? "normal",
          parentTaskId: msg.parentTaskId,
          createdBy: msg.fromAgentSlug,
        });
        const note = this.db.addTaskMessage({
          taskId: msg.parentTaskId,
          role: "system",
          senderSlug: msg.fromAgentSlug,
          senderName: "Điều phối Nội bộ NKI",
          content: `📤 Đã giao việc con **[${subTask.title}]** cho agent \`${msg.toAgentSlug}\`.`,
        });
        this.broadcastUi({ type: "message:created", message: note });
        break;
      }

      case "task:completed": {
        const agent = this.db.getAgent(msg.agentSlug);
        const reply = this.db.addTaskMessage({
          taskId: msg.taskId,
          role: "agent",
          senderSlug: msg.agentSlug,
          senderName: agent ? `${agent.avatarEmoji} ${agent.name}` : msg.agentSlug,
          content: msg.output,
        });
        const currentTask = this.db.getTask(msg.taskId);
        // Nếu trong lúc chạy đã xin phê duyệt thì giữ trạng thái awaiting_approval
        const nextStatus =
          currentTask?.status === "awaiting_approval"
            ? "awaiting_approval"
            : "completed";

        const summarySnippet = msg.output.replace(/\s+/g, " ").slice(0, 220);
        const updatedTask = this.db.updateTaskStatus(msg.taskId, nextStatus, {
          resultSummary:
            nextStatus === "awaiting_approval"
              ? currentTask?.resultSummary
              : summarySnippet,
          addTokens: msg.tokensUsed,
        });
        this.db.incrementAgentStats(msg.agentSlug, msg.tokensUsed);

        this.broadcastUi({ type: "message:created", message: reply });
        if (updatedTask) {
          this.broadcastUi({ type: "task:updated", task: updatedTask });
        }
        this.broadcastUi({
          type: "agents:updated",
          agents: this.db.listAgents(),
        });
        this.dispatchNextForAgent(msg.agentSlug);
        break;
      }

      case "task:failed": {
        const failMsg = this.db.addTaskMessage({
          taskId: msg.taskId,
          role: "system",
          senderSlug: msg.agentSlug,
          senderName: "Cảnh báo Hệ thống",
          content: `❌ Lỗi khi thực thi: ${msg.error}`,
        });
        const updatedTask = this.db.updateTaskStatus(msg.taskId, "failed", {
          resultSummary: msg.error.slice(0, 200),
        });
        this.db.setAgentBusy(msg.agentSlug, null);

        this.broadcastUi({ type: "message:created", message: failMsg });
        if (updatedTask) {
          this.broadcastUi({ type: "task:updated", task: updatedTask });
        }
        this.broadcastUi({
          type: "agents:updated",
          agents: this.db.listAgents(),
        });
        this.dispatchNextForAgent(msg.agentSlug);
        break;
      }

      case "agent:pong":
        break;
    }
  }

  // --------------------------------------------------------------------------
  // Task Dispatch & Human-in-the-Loop Continuity
  // --------------------------------------------------------------------------

  createAndDispatchTask(
    input: CreateTaskInput & { createdBy?: string; routineId?: string | null },
  ): TaskRecord {
    const task = this.db.createTask(input);
    this.broadcastUi({ type: "task:updated", task });
    this.dispatchNextForAgent(task.assignedAgentSlug);
    return task;
  }

  appendUserFollowUp(taskId: string, content: string): TaskRecord | null {
    const task = this.db.getTask(taskId);
    if (!task) return null;

    const msg = this.db.addTaskMessage({
      taskId,
      role: "user",
      senderSlug: "boss",
      senderName: "Ban Giám Đốc NKI",
      content,
    });
    const updated = this.db.updateTaskStatus(taskId, "queued");
    this.broadcastUi({ type: "message:created", message: msg });
    if (updated) {
      this.broadcastUi({ type: "task:updated", task: updated });
      this.dispatchNextForAgent(updated.assignedAgentSlug);
    }
    return updated;
  }

  resolveApprovalAndResume(id: string, input: ResolveApprovalInput) {
    const approval = this.db.resolveApproval(
      id,
      input.decision,
      input.reviewerNote ?? "",
    );
    if (!approval) return null;

    this.broadcastUi({ type: "approval:updated", approval });

    if (approval.taskId) {
      const task = this.db.getTask(approval.taskId);
      if (task) {
        const verdictLabel =
          input.decision === "approved"
            ? "✅ Sếp đã PHÊ DUYỆT (APPROVED)"
            : "⛔ Sếp đã TỪ CHỐI / YÊU CẦU CHỈNH SỬA (REJECTED)";
        const notePart = input.reviewerNote
          ? `\n- **Chỉ đạo của Sếp:** ${input.reviewerNote}`
          : "";
        const resumeMsg = this.db.addTaskMessage({
          taskId: task.id,
          role: "system",
          senderSlug: "boss",
          senderName: " Quyết định Phê duyệt",
          content: `${verdictLabel} mục "${approval.title}".${notePart}\nHãy tiếp tục hoàn tất công việc theo quyết định này.`,
        });
        const updatedTask = this.db.updateTaskStatus(task.id, "queued");
        this.broadcastUi({ type: "message:created", message: resumeMsg });
        if (updatedTask) {
          this.broadcastUi({ type: "task:updated", task: updatedTask });
          this.dispatchNextForAgent(updatedTask.assignedAgentSlug);
        }
      }
    }

    return approval;
  }

  dispatchNextForAgent(agentSlug: string): void {
    const agent = this.db.getAgent(agentSlug);
    if (!agent || agent.status === "busy") return;

    const worker = this.findWorkerForAgent(agentSlug);
    if (!worker) return;

    const nextTask = this.db.findNextQueuedTaskForAgent(agentSlug);
    if (!nextTask) return;

    this.db.setAgentBusy(agentSlug, nextTask.id);
    const runningTask = this.db.updateTaskStatus(nextTask.id, "running")!;

    this.sendToWorker(worker.ws, {
      type: "hub:dispatch_task",
      task: runningTask,
      messages: this.db.listTaskMessages(runningTask.id),
      resolvedApprovals: this.db.listResolvedApprovalsForTask(runningTask.id),
      kpis: this.db.listKpis(),
    });

    this.broadcastUi({ type: "task:updated", task: runningTask });
    this.broadcastUi({ type: "agents:updated", agents: this.db.listAgents() });
  }

  // --------------------------------------------------------------------------
  // Scheduled Routines (Cron)
  // --------------------------------------------------------------------------

  syncCronSchedules(): void {
    for (const job of this.scheduledJobs.values()) {
      job.stop();
    }
    this.scheduledJobs.clear();

    const routines = this.db.listRoutines();
    for (const routine of routines) {
      if (!routine.enabled) continue;
      if (!cron.validate(routine.cronExpr)) continue;

      const job = cron.schedule(routine.cronExpr, () => {
        this.triggerRoutineNow(routine.id);
      });
      this.scheduledJobs.set(routine.id, job);
    }
  }

  createRoutineAndSync(input: CreateRoutineInput): RoutineRecord {
    const created = this.db.createRoutine(input);
    this.syncCronSchedules();
    this.broadcastUi({ type: "routine:updated", routine: created });
    return created;
  }

  toggleRoutineAndSync(id: string, enabled: boolean): RoutineRecord | null {
    const updated = this.db.toggleRoutine(id, enabled);
    if (updated) {
      this.syncCronSchedules();
      this.broadcastUi({ type: "routine:updated", routine: updated });
    }
    return updated;
  }

  triggerRoutineNow(id: string): { routine: RoutineRecord; task: TaskRecord } | null {
    const routine = this.db.getRoutine(id);
    if (!routine) return null;

    const task = this.createAndDispatchTask({
      title: `[Lịch tự động] ${routine.title}`,
      description: routine.prompt,
      businessLine: routine.businessLine,
      assignedAgentSlug: routine.agentSlug,
      priority: "normal",
      createdBy: `routine:${routine.slug}`,
      routineId: routine.id,
    });

    const updatedRoutine = this.db.markRoutineTriggered(routine.id, task.id)!;
    this.broadcastUi({ type: "routine:updated", routine: updatedRoutine });
    return { routine: updatedRoutine, task };
  }

  shutdown(): void {
    this.shuttingDown = true;
    for (const job of this.scheduledJobs.values()) {
      job.stop();
    }
    this.scheduledJobs.clear();
    for (const w of this.workers.keys()) {
      w.terminate();
    }
    this.workers.clear();
    for (const u of this.uiClients) {
      u.terminate();
    }
    this.uiClients.clear();
    this.db.close();
  }
}
