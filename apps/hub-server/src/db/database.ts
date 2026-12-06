import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentManifest,
  AgentRecord,
  ApprovalGateCode,
  ApprovalRecord,
  ApprovalStatus,
  BusinessKpiRecord,
  BusinessLine,
  CreateRoutineInput,
  CreateTaskInput,
  ProfitProposalItem,
  RoutineRecord,
  TaskMessageRecord,
  TaskRecord,
  TaskStatus,
} from "@nki/protocol";

export class HubDatabase {
  public readonly sqlite: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.sqlite = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.sqlite.exec("PRAGMA journal_mode = WAL;");
    }
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
    this.seedDefaults();
  }

  private migrate(): void {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS agents (
        slug TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        title TEXT NOT NULL,
        department TEXT NOT NULL,
        business_line TEXT NOT NULL,
        reports_to TEXT NOT NULL,
        avatar_emoji TEXT NOT NULL DEFAULT '🤖',
        model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        description TEXT NOT NULL,
        tools_json TEXT NOT NULL DEFAULT '[]',
        routines_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'offline',
        active_task_id TEXT,
        total_runs INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        last_seen_at TEXT
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        business_line TEXT NOT NULL DEFAULT 'shared',
        assigned_agent_slug TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'boss',
        parent_task_id TEXT,
        routine_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        priority TEXT NOT NULL DEFAULT 'normal',
        result_summary TEXT,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_messages (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        sender_slug TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_name TEXT,
        tool_payload_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        agent_slug TEXT NOT NULL,
        gate_code TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'high',
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        proposed_action TEXT NOT NULL,
        details_json TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        reviewer_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS routines (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        agent_slug TEXT NOT NULL,
        cron_expr TEXT NOT NULL,
        human_schedule TEXT NOT NULL,
        business_line TEXT NOT NULL DEFAULT 'shared',
        prompt TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        last_task_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS business_kpis (
        business_line TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        orders_achieved INTEGER NOT NULL,
        orders_target INTEGER NOT NULL,
        ad_spend_vnd INTEGER NOT NULL,
        ad_budget_vnd INTEGER NOT NULL,
        cpa_vnd INTEGER NOT NULL,
        pace_status TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profit_proposals (
        id TEXT PRIMARY KEY,
        action_type TEXT NOT NULL,
        business_line TEXT NOT NULL,
        title TEXT NOT NULL,
        metric_evidence TEXT NOT NULL,
        recommendation TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();

    const kpiCount = this.sqlite
      .prepare("SELECT COUNT(*) as cnt FROM business_kpis")
      .get() as { cnt: number };

    if (kpiCount.cnt === 0) {
      const insertKpi = this.sqlite.prepare(`
        INSERT INTO business_kpis (
          business_line, label, orders_achieved, orders_target,
          ad_spend_vnd, ad_budget_vnd, cpa_vnd, pace_status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertKpi.run(
        "fnb",
        "F&B (Trà sữa Thái & Ăn vặt)",
        142,
        300,
        2840000,
        6000000,
        20000,
        "Đúng tiến độ",
        now,
      );
      insertKpi.run(
        "printing_3d",
        "Kỹ thuật 3D (In 3D & Phụ linh kiện)",
        68,
        150,
        2040000,
        5000000,
        30000,
        "Nhanh hơn +8%",
        now,
      );
    }

    const proposalCount = this.sqlite
      .prepare("SELECT COUNT(*) as cnt FROM profit_proposals")
      .get() as { cnt: number };

    if (proposalCount.cnt === 0) {
      const insertProposal = this.sqlite.prepare(`
        INSERT INTO profit_proposals (
          id, action_type, business_line, title, metric_evidence, recommendation, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      insertProposal.run(
        randomUUID(),
        "kill_loser",
        "fnb",
        "TẮT: Bài FB Feed 'Menu ăn vặt tổng hợp chung chung'",
        "Đã chi 180.000đ, chỉ ra 2 inbox hỏi giá không chốt (CPA > 90.000đ)",
        "Dừng nhóm quảng cáo chung chung, dồn ngân sách sang Hook đánh trúng nỗi đau đá tan loãng trà.",
        now,
      );
      insertProposal.run(
        randomUUID(),
        "scale_winner",
        "fnb",
        "TĂNG +20% NGÂN SÁCH: Reels 'Cận cảnh tách đá riêng cốt trà Thái đỏ đậm vị'",
        "CPA 16.500đ/đơn, chốt 19 đơn hôm qua, tỷ lệ xem hết 3s đầu đạt 48%",
        "Tăng ngân sách ngày thêm 20% (đúng ngưỡng an toàn không vỡ máy học Meta/TikTok).",
        now,
      );
      insertProposal.run(
        randomUUID(),
        "scale_winner",
        "printing_3d",
        "TĂNG +20% NGÂN SÁCH: Bài FB 'Gửi file STL báo giá 5 phút + sẵn kho tấm PEI nhám'",
        "CPA 24.000đ/đơn, chốt 7 đơn gia công & linh kiện kỹ thuật",
        "Giữ nguyên mẫu nội dung, bổ sung bình luận ghim hình chụp thước kẹp điện tử thực tế.",
        now,
      );
    }

    const approvalCount = this.sqlite
      .prepare("SELECT COUNT(*) as cnt FROM approvals")
      .get() as { cnt: number };

    if (approvalCount.cnt === 0) {
      const insertApproval = this.sqlite.prepare(`
        INSERT INTO approvals (
          id, task_id, agent_slug, gate_code, severity, title, summary,
          proposed_action, details_json, status, reviewer_note, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)
      `);
      insertApproval.run(
        randomUUID(),
        null,
        "ad-studio",
        "competitor_slip",
        "high",
        "Duyệt bài phản công nhanh F&B: Miễn phí đóng túi tách đá giữ trọn vị trà Thái",
        "Competitor Radar phát hiện 2 quán khu vực vừa tăng phí đóng gói & bị khách phàn nàn trà nhạt khi giao trưa. Ad Studio đã soạn xong kịch bản Reels 18s.",
        "Xuất bản kịch bản Reels 18s + bật thử nghiệm Click-to-Messenger ngân sách 150.000đ/ngày",
        JSON.stringify({
          hook3s: "Đặt trà Thái về tới văn phòng đá tan loãng toẹt? Xem cách NKI đóng túi đá riêng!",
          dailyBudgetVnd: 150000,
        }),
        now,
      );
      insertApproval.run(
        randomUUID(),
        null,
        "morning-report",
        "claim_verification",
        "high",
        "Xác nhận tồn kho & bật Ads Đầu phun Nozzle Thép Cứng 0.4mm Bambu Lab",
        "Nhu cầu tìm Nozzle thép cứng 0.4mm tăng mạnh trong cộng đồng in 3D tuần này. Cần xác nhận kho thực tế đủ hàng giao ngay trong 2h trước khi cam kết trên bài Ads.",
        "Xác nhận 24 chiếc NOZ-HS-04-BBL sẵn kho & cho phép bật nhóm Ads Phụ kiện 3D",
        JSON.stringify({
          sku: "NOZ-HS-04-BBL",
          recordedStock: 24,
          unitPriceVnd: 185000,
        }),
        now,
      );
    }
  }

  // --------------------------------------------------------------------------
  // Agents
  // --------------------------------------------------------------------------

  upsertAgentManifest(manifest: AgentManifest, online = true): AgentRecord {
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `
        INSERT INTO agents (
          slug, name, title, department, business_line, reports_to,
          avatar_emoji, model, description, tools_json, routines_json,
          status, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(slug) DO UPDATE SET
          name = excluded.name,
          title = excluded.title,
          department = excluded.department,
          business_line = excluded.business_line,
          reports_to = excluded.reports_to,
          avatar_emoji = excluded.avatar_emoji,
          model = excluded.model,
          description = excluded.description,
          tools_json = excluded.tools_json,
          routines_json = excluded.routines_json,
          status = CASE WHEN agents.status = 'busy' THEN 'busy' ELSE excluded.status END,
          last_seen_at = excluded.last_seen_at
      `,
      )
      .run(
        manifest.slug,
        manifest.name,
        manifest.title,
        manifest.department,
        manifest.businessLine,
        manifest.reportsTo,
        manifest.avatarEmoji,
        manifest.model,
        manifest.description,
        JSON.stringify(manifest.tools),
        JSON.stringify(manifest.defaultRoutines),
        online ? "online" : "offline",
        now,
      );

    for (const r of manifest.defaultRoutines) {
      this.sqlite
        .prepare(
          `
          INSERT INTO routines (
            id, slug, title, agent_slug, cron_expr, human_schedule,
            business_line, prompt, enabled, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(slug) DO UPDATE SET
            title = excluded.title,
            agent_slug = excluded.agent_slug,
            cron_expr = excluded.cron_expr,
            human_schedule = excluded.human_schedule,
            business_line = excluded.business_line,
            prompt = excluded.prompt
        `,
        )
        .run(
          randomUUID(),
          r.slug,
          r.title,
          manifest.slug,
          r.cronExpr,
          r.humanSchedule,
          r.businessLine,
          r.prompt,
          r.enabledByDefault ? 1 : 0,
          now,
        );
    }

    return this.getAgent(manifest.slug)!;
  }

  markAgentsOffline(slugs?: string[]): void {
    if (!slugs || slugs.length === 0) {
      this.sqlite
        .prepare("UPDATE agents SET status = 'offline', active_task_id = NULL")
        .run();
      return;
    }
    const stmt = this.sqlite.prepare(
      "UPDATE agents SET status = 'offline', active_task_id = NULL WHERE slug = ?",
    );
    for (const slug of slugs) stmt.run(slug);
  }

  setAgentBusy(slug: string, taskId: string | null): void {
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        "UPDATE agents SET status = ?, active_task_id = ?, last_seen_at = ? WHERE slug = ?",
      )
      .run(taskId ? "busy" : "online", taskId, now, slug);
  }

  incrementAgentStats(slug: string, tokensUsed: number): void {
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `
        UPDATE agents
        SET total_runs = total_runs + 1,
            total_tokens = total_tokens + ?,
            status = 'online',
            active_task_id = NULL,
            last_seen_at = ?
        WHERE slug = ?
      `,
      )
      .run(tokensUsed, now, slug);
  }

  getAgent(slug: string): AgentRecord | null {
    const row = this.sqlite
      .prepare("SELECT * FROM agents WHERE slug = ?")
      .get(slug) as Record<string, unknown> | undefined;
    return row ? this.mapAgentRow(row) : null;
  }

  listAgents(): AgentRecord[] {
    const rows = this.sqlite
      .prepare(
        `
        SELECT * FROM agents
        ORDER BY
          CASE department
            WHEN 'executive' THEN 1
            WHEN 'marketing' THEN 2
            WHEN 'operations' THEN 3
            ELSE 4
          END,
          name ASC
      `,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAgentRow(r));
  }

  private mapAgentRow(row: Record<string, unknown>): AgentRecord {
    return {
      slug: String(row.slug),
      name: String(row.name),
      title: String(row.title),
      department: row.department as AgentRecord["department"],
      businessLine: row.business_line as BusinessLine,
      reportsTo: String(row.reports_to),
      avatarEmoji: String(row.avatar_emoji),
      model: String(row.model),
      description: String(row.description),
      tools: JSON.parse(String(row.tools_json || "[]")),
      defaultRoutines: JSON.parse(String(row.routines_json || "[]")),
      status: row.status as AgentRecord["status"],
      activeTaskId: row.active_task_id ? String(row.active_task_id) : null,
      totalRuns: Number(row.total_runs ?? 0),
      totalTokens: Number(row.total_tokens ?? 0),
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
    };
  }

  // --------------------------------------------------------------------------
  // Tasks & Messages
  // --------------------------------------------------------------------------

  createTask(
    input: CreateTaskInput & { createdBy?: string; routineId?: string | null },
  ): TaskRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `
        INSERT INTO tasks (
          id, title, description, business_line, assigned_agent_slug,
          created_by, parent_task_id, routine_id, status, priority,
          result_summary, tokens_used, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, NULL, 0, ?, ?)
      `,
      )
      .run(
        id,
        input.title,
        input.description,
        input.businessLine,
        input.assignedAgentSlug,
        input.createdBy ?? "boss",
        input.parentTaskId ?? null,
        input.routineId ?? null,
        input.priority ?? "normal",
        now,
        now,
      );

    this.addTaskMessage({
      taskId: id,
      role: input.createdBy && input.createdBy !== "boss" ? "system" : "user",
      senderSlug: input.createdBy ?? "boss",
      senderName:
        input.createdBy && input.createdBy !== "boss"
          ? `Giao việc từ ${input.createdBy}`
          : "Ban Giám Đốc NKI",
      content: input.description,
    });

    return this.getTask(id)!;
  }

  getTask(id: string): TaskRecord | null {
    const row = this.sqlite
      .prepare("SELECT * FROM tasks WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapTaskRow(row) : null;
  }

  listTasks(limit = 50): TaskRecord[] {
    const rows = this.sqlite
      .prepare("SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  findNextQueuedTaskForAgent(agentSlug: string): TaskRecord | null {
    const row = this.sqlite
      .prepare(
        `
        SELECT * FROM tasks
        WHERE assigned_agent_slug = ? AND status = 'queued'
        ORDER BY
          CASE priority
            WHEN 'urgent' THEN 1
            WHEN 'high' THEN 2
            WHEN 'normal' THEN 3
            ELSE 4
          END,
          created_at ASC
        LIMIT 1
      `,
      )
      .get(agentSlug) as Record<string, unknown> | undefined;
    return row ? this.mapTaskRow(row) : null;
  }

  updateTaskStatus(
    id: string,
    status: TaskStatus,
    extra?: { resultSummary?: string | null; addTokens?: number },
  ): TaskRecord | null {
    const now = new Date().toISOString();
    const current = this.getTask(id);
    if (!current) return null;

    const summary =
      extra?.resultSummary !== undefined ? extra.resultSummary : current.resultSummary;
    const tokens = current.tokensUsed + (extra?.addTokens ?? 0);

    this.sqlite
      .prepare(
        `
        UPDATE tasks
        SET status = ?, result_summary = ?, tokens_used = ?, updated_at = ?
        WHERE id = ?
      `,
      )
      .run(status, summary, tokens, now, id);

    return this.getTask(id);
  }

  addTaskMessage(params: {
    taskId: string;
    role: TaskMessageRecord["role"];
    senderSlug: string;
    senderName: string;
    content: string;
    toolName?: string | null;
    toolPayload?: unknown;
  }): TaskMessageRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    const payloadJson =
      params.toolPayload !== undefined ? JSON.stringify(params.toolPayload) : null;

    this.sqlite
      .prepare(
        `
        INSERT INTO task_messages (
          id, task_id, role, sender_slug, sender_name,
          content, tool_name, tool_payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        id,
        params.taskId,
        params.role,
        params.senderSlug,
        params.senderName,
        params.content,
        params.toolName ?? null,
        payloadJson,
        now,
      );

    this.sqlite
      .prepare("UPDATE tasks SET updated_at = ? WHERE id = ?")
      .run(now, params.taskId);

    return {
      id,
      taskId: params.taskId,
      role: params.role,
      senderSlug: params.senderSlug,
      senderName: params.senderName,
      content: params.content,
      toolName: params.toolName ?? null,
      toolPayloadJson: payloadJson,
      createdAt: now,
    };
  }

  listTaskMessages(taskId: string): TaskMessageRecord[] {
    const rows = this.sqlite
      .prepare("SELECT * FROM task_messages WHERE task_id = ? ORDER BY created_at ASC")
      .all(taskId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      taskId: String(r.task_id),
      role: r.role as TaskMessageRecord["role"],
      senderSlug: String(r.sender_slug),
      senderName: String(r.sender_name),
      content: String(r.content),
      toolName: r.tool_name ? String(r.tool_name) : null,
      toolPayloadJson: r.tool_payload_json ? String(r.tool_payload_json) : null,
      createdAt: String(r.created_at),
    }));
  }

  private mapTaskRow(row: Record<string, unknown>): TaskRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      description: String(row.description),
      businessLine: row.business_line as BusinessLine,
      assignedAgentSlug: String(row.assigned_agent_slug),
      createdBy: String(row.created_by),
      parentTaskId: row.parent_task_id ? String(row.parent_task_id) : null,
      routineId: row.routine_id ? String(row.routine_id) : null,
      status: row.status as TaskStatus,
      priority: row.priority as TaskRecord["priority"],
      resultSummary: row.result_summary ? String(row.result_summary) : null,
      tokensUsed: Number(row.tokens_used ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // --------------------------------------------------------------------------
  // 8-Gate Approvals
  // --------------------------------------------------------------------------

  createApproval(params: {
    taskId: string | null;
    agentSlug: string;
    gateCode: ApprovalGateCode;
    severity: "medium" | "high" | "critical";
    title: string;
    summary: string;
    proposedAction: string;
    details?: Record<string, unknown>;
  }): ApprovalRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    const detailsJson = params.details ? JSON.stringify(params.details) : null;

    this.sqlite
      .prepare(
        `
        INSERT INTO approvals (
          id, task_id, agent_slug, gate_code, severity, title,
          summary, proposed_action, details_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `,
      )
      .run(
        id,
        params.taskId,
        params.agentSlug,
        params.gateCode,
        params.severity,
        params.title,
        params.summary,
        params.proposedAction,
        detailsJson,
        now,
      );

    return this.getApproval(id)!;
  }

  getApproval(id: string): ApprovalRecord | null {
    const row = this.sqlite
      .prepare("SELECT * FROM approvals WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapApprovalRow(row) : null;
  }

  listApprovals(status?: ApprovalStatus): ApprovalRecord[] {
    const rows = status
      ? (this.sqlite
          .prepare("SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC")
          .all(status) as Array<Record<string, unknown>>)
      : (this.sqlite
          .prepare(
            `
            SELECT * FROM approvals
            ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC
          `,
          )
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapApprovalRow(r));
  }

  listResolvedApprovalsForTask(taskId: string): ApprovalRecord[] {
    const rows = this.sqlite
      .prepare(
        "SELECT * FROM approvals WHERE task_id = ? AND status != 'pending' ORDER BY resolved_at ASC",
      )
      .all(taskId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapApprovalRow(r));
  }

  resolveApproval(
    id: string,
    decision: "approved" | "rejected",
    reviewerNote: string,
  ): ApprovalRecord | null {
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `
        UPDATE approvals
        SET status = ?, reviewer_note = ?, resolved_at = ?
        WHERE id = ?
      `,
      )
      .run(decision, reviewerNote || null, now, id);
    return this.getApproval(id);
  }

  private mapApprovalRow(row: Record<string, unknown>): ApprovalRecord {
    return {
      id: String(row.id),
      taskId: row.task_id ? String(row.task_id) : null,
      agentSlug: String(row.agent_slug),
      gateCode: row.gate_code as ApprovalGateCode,
      severity: row.severity as ApprovalRecord["severity"],
      title: String(row.title),
      summary: String(row.summary),
      proposedAction: String(row.proposed_action),
      detailsJson: row.details_json ? String(row.details_json) : null,
      status: row.status as ApprovalStatus,
      reviewerNote: row.reviewer_note ? String(row.reviewer_note) : null,
      createdAt: String(row.created_at),
      resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    };
  }

  // --------------------------------------------------------------------------
  // Routines & KPIs
  // --------------------------------------------------------------------------

  listRoutines(): RoutineRecord[] {
    const rows = this.sqlite
      .prepare("SELECT * FROM routines ORDER BY cron_expr ASC, title ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRoutineRow(r));
  }

  getRoutine(id: string): RoutineRecord | null {
    const row = this.sqlite
      .prepare("SELECT * FROM routines WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapRoutineRow(row) : null;
  }

  createRoutine(input: CreateRoutineInput): RoutineRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `
        INSERT INTO routines (
          id, slug, title, agent_slug, cron_expr, human_schedule,
          business_line, prompt, enabled, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        id,
        input.slug,
        input.title,
        input.agentSlug,
        input.cronExpr,
        input.humanSchedule,
        input.businessLine,
        input.prompt,
        input.enabled ? 1 : 0,
        now,
      );
    return this.getRoutine(id)!;
  }

  toggleRoutine(id: string, enabled: boolean): RoutineRecord | null {
    this.sqlite
      .prepare("UPDATE routines SET enabled = ? WHERE id = ?")
      .run(enabled ? 1 : 0, id);
    return this.getRoutine(id);
  }

  markRoutineTriggered(id: string, taskId: string): RoutineRecord | null {
    const now = new Date().toISOString();
    this.sqlite
      .prepare("UPDATE routines SET last_run_at = ?, last_task_id = ? WHERE id = ?")
      .run(now, taskId, id);
    return this.getRoutine(id);
  }

  private mapRoutineRow(row: Record<string, unknown>): RoutineRecord {
    return {
      id: String(row.id),
      slug: String(row.slug),
      title: String(row.title),
      agentSlug: String(row.agent_slug),
      cronExpr: String(row.cron_expr),
      humanSchedule: String(row.human_schedule),
      businessLine: row.business_line as BusinessLine,
      prompt: String(row.prompt),
      enabled: Boolean(row.enabled),
      lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
      lastTaskId: row.last_task_id ? String(row.last_task_id) : null,
      createdAt: String(row.created_at),
    };
  }

  listKpis(): BusinessKpiRecord[] {
    const rows = this.sqlite
      .prepare("SELECT * FROM business_kpis ORDER BY business_line ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      businessLine: r.business_line as "fnb" | "printing_3d",
      label: String(r.label),
      ordersAchieved: Number(r.orders_achieved),
      ordersTarget: Number(r.orders_target),
      adSpendVnd: Number(r.ad_spend_vnd),
      adBudgetVnd: Number(r.ad_budget_vnd),
      cpaVnd: Number(r.cpa_vnd),
      paceStatus: String(r.pace_status),
      updatedAt: String(rowUpdatedAt(r)),
    }));
  }

  updateKpi(
    businessLine: "fnb" | "printing_3d",
    patch: Partial<Pick<BusinessKpiRecord, "ordersAchieved" | "ordersTarget" | "adSpendVnd" | "adBudgetVnd" | "paceStatus">>,
  ): BusinessKpiRecord | null {
    const existing = this.listKpis().find((k) => k.businessLine === businessLine);
    if (!existing) return null;

    const ordersAchieved = patch.ordersAchieved ?? existing.ordersAchieved;
    const ordersTarget = patch.ordersTarget ?? existing.ordersTarget;
    const adSpendVnd = patch.adSpendVnd ?? existing.adSpendVnd;
    const adBudgetVnd = patch.adBudgetVnd ?? existing.adBudgetVnd;
    const cpaVnd = ordersAchieved > 0 ? Math.round(adSpendVnd / ordersAchieved) : 0;
    const paceStatus = patch.paceStatus ?? existing.paceStatus;
    const now = new Date().toISOString();

    this.sqlite
      .prepare(
        `
        UPDATE business_kpis
        SET orders_achieved = ?, orders_target = ?, ad_spend_vnd = ?,
            ad_budget_vnd = ?, cpa_vnd = ?, pace_status = ?, updated_at = ?
        WHERE business_line = ?
      `,
      )
      .run(
        ordersAchieved,
        ordersTarget,
        adSpendVnd,
        adBudgetVnd,
        cpaVnd,
        paceStatus,
        now,
        businessLine,
      );

    return this.listKpis().find((k) => k.businessLine === businessLine) ?? null;
  }

  listProfitProposals(): ProfitProposalItem[] {
    const rows = this.sqlite
      .prepare("SELECT * FROM profit_proposals ORDER BY created_at DESC LIMIT 10")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      actionType: r.action_type as ProfitProposalItem["actionType"],
      businessLine: r.business_line as BusinessLine,
      title: String(r.title),
      metricEvidence: String(r.metric_evidence),
      recommendation: String(r.recommendation),
      createdAt: String(r.created_at),
    }));
  }

  close(): void {
    this.sqlite.close();
  }
}

function rowUpdatedAt(r: Record<string, unknown>): string {
  return String(r.updated_at ?? new Date().toISOString());
}
