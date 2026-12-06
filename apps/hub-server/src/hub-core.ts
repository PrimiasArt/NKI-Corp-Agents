import cron from "node-cron";
import type { WebSocket } from "ws";
import type {
  AgentRecord,
  AgentToHubWsMessage,
  CreateDataSourceInput,
  CreateRoutineInput,
  CreateTaskInput,
  DataSourceRecord,
  HubOverviewSnapshot,
  HubToAgentWsMessage,
  HubUiWsEvent,
  ResolveApprovalInput,
  RoutineRecord,
  TaskRecord,
  UpsertAgentUiInput,
} from "@nki/protocol";
import { syncExternalDataSource } from "./connectors/data-fetcher.js";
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
  private dataSyncJob: cron.ScheduledTask | null = null;
  private shuttingDown = false;

  constructor(
    public readonly db: HubDatabase,
    private readonly hubSecret: string,
    public readonly hubPublicUrl: string = "http://127.0.0.1:3200",
  ) {
    this.db.markAgentsOffline();
    this.syncCronSchedules();
    // Tự động đồng bộ làm mới các nguồn dữ liệu (Google Sheets / URL / API) mỗi 15 phút
    this.dataSyncJob = cron.schedule("*/15 * * * *", () => {
      void this.syncAllEnabledDataSources();
    });
  }

  // --------------------------------------------------------------------------
  // Overview & Snapshots
  // --------------------------------------------------------------------------

  getOverview(): HubOverviewSnapshot {
    const agents = this.db.listAgents();
    const tasks = this.db.listTasks(25);
    const pendingApprovals = this.db.listApprovals("pending");
    const dataSources = this.db.listDataSources();

    return {
      serverTime: new Date().toISOString(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      hubPublicUrl: this.hubPublicUrl,
      agents,
      kpis: this.db.listKpis(),
      proposals: this.db.listProfitProposals(),
      dataSourcesCount: dataSources.length,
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
  // Web-UI Dynamic Agent Management
  // --------------------------------------------------------------------------

  private hasActiveWorker(): boolean {
    for (const w of this.workers.values()) {
      if (w.ws.readyState === w.ws.OPEN) return true;
    }
    return false;
  }

  upsertUiAgentAndBroadcast(input: UpsertAgentUiInput): AgentRecord {
    const workerOnline = this.hasActiveWorker();
    const agent = this.db.upsertUiAgent(input, workerOnline);

    for (const worker of this.workers.values()) {
      if (worker.ws.readyState === worker.ws.OPEN) {
        worker.agentSlugs.add(agent.slug);
        this.sendToWorker(worker.ws, {
          type: "hub:sync_agent",
          action: "upsert",
          agentSlug: agent.slug,
          agent,
        });
      }
    }

    this.broadcastUi({
      type: "agents:updated",
      agents: this.db.listAgents(),
    });
    this.dispatchNextForAgent(agent.slug);
    return agent;
  }

  deleteAgentAndBroadcast(slug: string): boolean {
    const ok = this.db.deleteAgent(slug);
    if (!ok) return false;

    for (const worker of this.workers.values()) {
      worker.agentSlugs.delete(slug);
      if (worker.ws.readyState === worker.ws.OPEN) {
        this.sendToWorker(worker.ws, {
          type: "hub:sync_agent",
          action: "delete",
          agentSlug: slug,
        });
      }
    }

    this.syncCronSchedules();
    this.broadcastUi({
      type: "agents:updated",
      agents: this.db.listAgents(),
    });
    return true;
  }

  // --------------------------------------------------------------------------
  // External Real Data Sources & Incoming Webhooks
  // --------------------------------------------------------------------------

  async createDataSourceAndSync(
    input: CreateDataSourceInput,
  ): Promise<DataSourceRecord> {
    const created = this.db.createDataSource(input);
    this.broadcastUi({
      type: "datasources:updated",
      dataSources: this.db.listDataSources(),
    });

    if (created.sourceType !== "incoming_webhook" && created.url.trim()) {
      return (await this.syncDataSourceById(created.id)) ?? created;
    }
    return created;
  }

  async syncDataSourceById(id: string): Promise<DataSourceRecord | null> {
    const source = this.db.getDataSource(id);
    if (!source) return null;

    try {
      const res = await syncExternalDataSource(source);
      if (res.kpiPatches && res.kpiPatches.length > 0) {
        for (const patch of res.kpiPatches) {
          const { businessLine, ...fields } = patch;
          this.db.updateKpi(businessLine, fields);
        }
        this.broadcastUi({ type: "snapshot:updated" });
      }

      const updated = this.db.updateDataSourceSync(source.id, {
        status: "ok",
        error: null,
        preview: res.preview,
        data: res.data,
        rowCount: res.rowCount,
      });
      this.broadcastUi({
        type: "datasources:updated",
        dataSources: this.db.listDataSources(),
      });
      return updated;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const updated = this.db.updateDataSourceSync(source.id, {
        status: "error",
        error: errMsg,
      });
      this.broadcastUi({
        type: "datasources:updated",
        dataSources: this.db.listDataSources(),
      });
      return updated;
    }
  }

  async syncAllEnabledDataSources(): Promise<void> {
    const sources = this.db
      .listDataSources()
      .filter((s) => s.enabled && s.sourceType !== "incoming_webhook");
    for (const s of sources) {
      await this.syncDataSourceById(s.id);
    }
  }

  receiveIncomingWebhook(
    slug: string,
    payload: Record<string, unknown>,
  ): {
    source: DataSourceRecord;
    triggeredTask: TaskRecord | null;
  } | null {
    const updatedSource = this.db.appendWebhookPayload(slug, payload);
    if (!updatedSource) return null;

    // Tự động cộng đơn hàng / chi tiêu Ads thật nếu payload có gửi kèm
    const rawLine = String(payload.businessLine ?? updatedSource.businessLine);
    if (rawLine === "fnb" || rawLine === "printing_3d") {
      const currentKpi = this.db
        .listKpis()
        .find((k) => k.businessLine === rawLine);
      if (currentKpi) {
        const addOrders = Number(payload.addOrders ?? 0);
        const ordersAchieved =
          payload.ordersAchieved !== undefined
            ? Number(payload.ordersAchieved)
            : addOrders > 0
              ? currentKpi.ordersAchieved + addOrders
              : undefined;
        const adSpendVnd =
          payload.adSpendVnd !== undefined
            ? Number(payload.adSpendVnd)
            : undefined;

        if (ordersAchieved !== undefined || adSpendVnd !== undefined) {
          this.db.updateKpi(rawLine, {
            ...(ordersAchieved !== undefined ? { ordersAchieved } : {}),
            ...(adSpendVnd !== undefined ? { adSpendVnd } : {}),
          });
          this.broadcastUi({ type: "snapshot:updated" });
        }
      }
    }

    let triggeredTask: TaskRecord | null = null;
    if (updatedSource.triggerAgentSlug) {
      triggeredTask = this.createAndDispatchTask({
        title: `[Webhook: ${updatedSource.name}] Sự kiện dữ liệu mới`,
        description: `Nhận dữ liệu mới từ Webhook '${updatedSource.slug}':\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\`\nHãy xử lý theo đúng quy trình nghiệp vụ.`,
        businessLine: updatedSource.businessLine,
        assignedAgentSlug: updatedSource.triggerAgentSlug,
        priority: "high",
        createdBy: `webhook:${updatedSource.slug}`,
      });
    }

    this.broadcastUi({
      type: "datasources:updated",
      dataSources: this.db.listDataSources(),
    });

    return { source: updatedSource, triggeredTask };
  }

  deleteDataSourceAndBroadcast(id: string): boolean {
    const ok = this.db.deleteDataSource(id);
    if (ok) {
      this.broadcastUi({
        type: "datasources:updated",
        dataSources: this.db.listDataSources(),
      });
    }
    return ok;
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
      if (
        worker.agentSlugs.has(agentSlug) &&
        worker.ws.readyState === worker.ws.OPEN
      ) {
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

        // Gắn luôn toàn bộ Agents được tạo từ Web UI vào Worker này để chạy động
        const uiManagedAgents = this.db
          .listAgents()
          .filter((a) => a.sourceOrigin === "ui" || a.isCustomized);
        const uiSlugs = uiManagedAgents.map((a) => a.slug);
        for (const s of uiSlugs) slugs.add(s);
        if (uiSlugs.length > 0) {
          this.db.markAllAgentsOnline(uiSlugs);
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
          uiManagedAgents: this.db
            .listAgents()
            .filter((a) => a.sourceOrigin === "ui" || a.isCustomized),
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
          senderName: "Quyết định Phê duyệt",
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
      agentConfig: agent,
      task: runningTask,
      messages: this.db.listTaskMessages(runningTask.id),
      resolvedApprovals: this.db.listResolvedApprovalsForTask(runningTask.id),
      kpis: this.db.listKpis(),
      dataSources: this.db.listDataSources(),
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
    this.dataSyncJob?.stop();
    this.dataSyncJob = null;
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
