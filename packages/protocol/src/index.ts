import { z } from "zod";

export const DepartmentIdSchema = z.enum([
  "executive",
  "marketing",
  "operations",
  "custom",
]);
export type DepartmentId = z.infer<typeof DepartmentIdSchema>;

export const DEPARTMENT_LABELS: Record<DepartmentId, string> = {
  executive: "Ban Điều Hành",
  marketing: "Phòng Marketing Đa Kênh",
  operations: "Phòng Vận Hành F&B & In 3D",
  custom: "Phòng Ban Chuyên Biệt",
};

export const BusinessLineSchema = z.enum(["fnb", "printing_3d", "shared"]);
export type BusinessLine = z.infer<typeof BusinessLineSchema>;

export const BUSINESS_LINE_LABELS: Record<BusinessLine, string> = {
  fnb: "F&B: Trà Sữa Thái & Ăn Vặt",
  printing_3d: "Kỹ Thuật 3D: Gia Công & Linh Kiện",
  shared: "Toàn NKI Corp (Liên Mảng)",
};

export const AVAILABLE_AGENT_TOOLS = [
  {
    name: "fetch_live_url",
    label: "Đọc trực tiếp trang Web / URL ngoài",
  },
  {
    name: "query_data_source",
    label: "Đọc dữ liệu từ Google Sheets / API / Webhook đã nối",
  },
  {
    name: "calculate_3d_print_quote",
    label: "Tính báo giá gia công In 3D (FDM/Resin)",
  },
  {
    name: "lookup_3d_spare_parts",
    label: "Tra cứu tồn kho linh kiện & nhựa in 3D",
  },
  {
    name: "calculate_fnb_order_combo",
    label: "Tính đơn & combo Trà sữa Thái / Ăn vặt tách đá",
  },
  {
    name: "read_nki_knowledge",
    label: "Đọc sổ tay thương hiệu & từ điển khách hàng NKI",
  },
  {
    name: "read_business_kpis",
    label: "Đọc số liệu KPI đơn hàng, chi phí Ads & CPA",
  },
  {
    name: "request_boss_approval",
    label: "Trình Sếp duyệt (8 điểm dừng bắt buộc)",
  },
  {
    name: "delegate_subtask",
    label: "Giao việc con cho Agent khác trên Hub",
  },
] as const;

export const ApprovalGateCodeSchema = z.enum([
  "ad_ready_to_launch",
  "competitor_slip",
  "claim_verification",
  "winner_budget_increase",
  "vip_custom_quote",
  "angry_complaint",
  "behind_goal_pace",
  "ad_account_health",
]);
export type ApprovalGateCode = z.infer<typeof ApprovalGateCodeSchema>;

export const AgentRoutineSeedSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  cronExpr: z.string().min(1),
  humanSchedule: z.string().min(1),
  businessLine: BusinessLineSchema,
  prompt: z.string().min(1),
  enabledByDefault: z.boolean().default(true),
});
export type AgentRoutineSeed = z.infer<typeof AgentRoutineSeedSchema>;

export const AgentManifestSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  title: z.string().min(1),
  department: DepartmentIdSchema,
  businessLine: BusinessLineSchema,
  reportsTo: z.string().min(1),
  avatarEmoji: z.string().default("🤖"),
  model: z.string().default("gemini-4-hydrogen"),
  description: z.string().min(1),
  systemPrompt: z.string().default(""),
  tools: z.array(z.string()).default([]),
  defaultRoutines: z.array(AgentRoutineSeedSchema).default([]),
});
export type AgentManifest = z.infer<typeof AgentManifestSchema>;

export const UpsertAgentUiInputSchema = z.object({
  slug: z
    .string()
    .min(2, "Mã định danh (slug) tối thiểu 2 ký tự")
    .regex(/^[a-z0-9-]+$/, "Slug chỉ gồm chữ thường a-z, số 0-9 và dấu gạch ngang (-)"),
  name: z.string().min(1, "Tên Agent không được để trống"),
  title: z.string().min(1, "Chức danh không được để trống"),
  department: DepartmentIdSchema.default("custom"),
  businessLine: BusinessLineSchema.default("shared"),
  reportsTo: z.string().min(1).default("ceo"),
  avatarEmoji: z.string().min(1).default("🤖"),
  model: z.string().min(1).default("gemini-4-hydrogen"),
  description: z.string().min(1, "Mô tả ngắn không được để trống"),
  systemPrompt: z.string().min(1, "Hướng dẫn nghiệp vụ (System Prompt) không được để trống"),
  tools: z.array(z.string()).default([
    "fetch_live_url",
    "query_data_source",
    "read_nki_knowledge",
    "request_boss_approval",
  ]),
});
export type UpsertAgentUiInput = z.infer<typeof UpsertAgentUiInputSchema>;

export const AgentStatusSchema = z.enum(["online", "busy", "offline"]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export interface AgentRecord extends AgentManifest {
  sourceOrigin: "code" | "ui";
  isCustomized: boolean;
  status: AgentStatus;
  activeTaskId: string | null;
  totalRuns: number;
  totalTokens: number;
  lastSeenAt: string | null;
}

// ============================================================================
// Nguồn Dữ Liệu Thật (Data Sources / Connectors: Google Sheets, URL, REST API, Webhook)
// ============================================================================

export const DataSourceTypeSchema = z.enum([
  "google_sheets_csv",
  "webpage_url",
  "rest_json_api",
  "incoming_webhook",
]);
export type DataSourceType = z.infer<typeof DataSourceTypeSchema>;

export const DATA_SOURCE_TYPE_LABELS: Record<DataSourceType, string> = {
  google_sheets_csv: "📊 Google Sheets (CSV / Link chia sẻ)",
  webpage_url: "🌐 Trang Web / URL Đối thủ trực tiếp",
  rest_json_api: "🔌 REST API JSON (Bán hàng / Ads / Sàn)",
  incoming_webhook: "⚡ Incoming Webhook (Nhận đẩy đơn tức thì)",
};

export const DataSourceSyncTargetSchema = z.enum([
  "none",
  "kpis",
]);
export type DataSourceSyncTarget = z.infer<typeof DataSourceSyncTargetSchema>;

export interface DataSourceRecord {
  id: string;
  slug: string;
  name: string;
  sourceType: DataSourceType;
  businessLine: BusinessLine;
  url: string;
  method: "GET" | "POST";
  headersJson: string;
  syncTarget: DataSourceSyncTarget;
  triggerAgentSlug: string | null;
  enabled: boolean;
  lastSyncedAt: string | null;
  lastStatus: "never" | "ok" | "error";
  lastError: string | null;
  cachedPreview: string | null;
  cachedDataJson: string | null;
  rowCount: number;
  createdAt: string;
}

export const CreateDataSourceInputSchema = z.object({
  slug: z
    .string()
    .min(2)
    .regex(/^[a-z0-9-]+$/, "Slug chỉ gồm chữ thường a-z, số 0-9 và dấu gạch ngang (-)"),
  name: z.string().min(1, "Tên nguồn dữ liệu không được để trống"),
  sourceType: DataSourceTypeSchema,
  businessLine: BusinessLineSchema.default("shared"),
  url: z.string().default(""),
  method: z.enum(["GET", "POST"]).default("GET"),
  headersJson: z.string().default("{}"),
  syncTarget: DataSourceSyncTargetSchema.default("none"),
  triggerAgentSlug: z.string().nullable().optional().default(null),
  enabled: z.boolean().default(true),
});
export type CreateDataSourceInput = z.infer<typeof CreateDataSourceInputSchema>;

// ============================================================================
// Tasks, Approvals, Routines & KPIs
// ============================================================================

export const TaskStatusSchema = z.enum([
  "queued",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskPrioritySchema = z.enum(["low", "normal", "high", "urgent"]);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  businessLine: BusinessLine;
  assignedAgentSlug: string;
  createdBy: string;
  parentTaskId: string | null;
  routineId: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  resultSummary: string | null;
  tokensUsed: number;
  createdAt: string;
  updatedAt: string;
}

export interface TaskMessageRecord {
  id: string;
  taskId: string;
  role: "user" | "agent" | "system" | "tool";
  senderSlug: string;
  senderName: string;
  content: string;
  toolName: string | null;
  toolPayloadJson: string | null;
  createdAt: string;
}

export const CreateTaskInputSchema = z.object({
  title: z.string().min(1, "Tiêu đề công việc không được để trống"),
  description: z.string().min(1, "Nội dung yêu cầu không được để trống"),
  businessLine: BusinessLineSchema.default("shared"),
  assignedAgentSlug: z.string().min(1),
  priority: TaskPrioritySchema.default("normal"),
  parentTaskId: z.string().nullable().optional(),
});
export type CreateTaskInput = z.infer<typeof CreateTaskInputSchema>;

export const SendTaskMessageInputSchema = z.object({
  content: z.string().min(1, "Tin nhắn không được để trống"),
});
export type SendTaskMessageInput = z.infer<typeof SendTaskMessageInputSchema>;

export const ApprovalStatusSchema = z.enum(["pending", "approved", "rejected"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export interface ApprovalRecord {
  id: string;
  taskId: string | null;
  agentSlug: string;
  gateCode: ApprovalGateCode;
  severity: "medium" | "high" | "critical";
  title: string;
  summary: string;
  proposedAction: string;
  detailsJson: string | null;
  status: ApprovalStatus;
  reviewerNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export const ResolveApprovalInputSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reviewerNote: z.string().optional().default(""),
});
export type ResolveApprovalInput = z.infer<typeof ResolveApprovalInputSchema>;

export interface RoutineRecord {
  id: string;
  slug: string;
  title: string;
  agentSlug: string;
  cronExpr: string;
  humanSchedule: string;
  businessLine: BusinessLine;
  prompt: string;
  enabled: boolean;
  lastRunAt: string | null;
  lastTaskId: string | null;
  createdAt: string;
}

export const CreateRoutineInputSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  agentSlug: z.string().min(1),
  cronExpr: z.string().min(1),
  humanSchedule: z.string().min(1),
  businessLine: BusinessLineSchema.default("shared"),
  prompt: z.string().min(1),
  enabled: z.boolean().default(true),
});
export type CreateRoutineInput = z.infer<typeof CreateRoutineInputSchema>;

export interface BusinessKpiRecord {
  businessLine: "fnb" | "printing_3d";
  label: string;
  ordersAchieved: number;
  ordersTarget: number;
  adSpendVnd: number;
  adBudgetVnd: number;
  cpaVnd: number;
  paceStatus: string;
  updatedAt: string;
}

export interface ProfitProposalItem {
  id: string;
  actionType: "kill_loser" | "scale_winner" | "counter_angle";
  businessLine: BusinessLine;
  title: string;
  metricEvidence: string;
  recommendation: string;
  createdAt: string;
}

export interface HubOverviewSnapshot {
  serverTime: string;
  geminiConfigured: boolean;
  hubPublicUrl: string;
  agents: AgentRecord[];
  kpis: BusinessKpiRecord[];
  proposals: ProfitProposalItem[];
  dataSourcesCount: number;
  pendingApprovalsCount: number;
  activeTasksCount: number;
  recentTasks: TaskRecord[];
}

// ============================================================================
// Giao thức WebSocket 2 chiều giữa NKI Hub <-> NKI Agents Worker
// ============================================================================

export type AgentToHubWsMessage =
  | {
      type: "agent:register";
      secret: string;
      workerName: string;
      agents: AgentManifest[];
    }
  | {
      type: "task:started";
      taskId: string;
      agentSlug: string;
    }
  | {
      type: "task:delta";
      taskId: string;
      agentSlug: string;
      delta: string;
    }
  | {
      type: "task:tool_event";
      taskId: string;
      agentSlug: string;
      phase: "call" | "result";
      toolName: string;
      payload: unknown;
    }
  | {
      type: "task:request_approval";
      taskId: string;
      agentSlug: string;
      gateCode: ApprovalGateCode;
      severity: "medium" | "high" | "critical";
      title: string;
      summary: string;
      proposedAction: string;
      details?: Record<string, unknown>;
    }
  | {
      type: "task:delegate";
      parentTaskId: string;
      fromAgentSlug: string;
      toAgentSlug: string;
      title: string;
      description: string;
      businessLine: BusinessLine;
      priority?: TaskPriority;
    }
  | {
      type: "task:completed";
      taskId: string;
      agentSlug: string;
      output: string;
      tokensUsed: number;
    }
  | {
      type: "task:failed";
      taskId: string;
      agentSlug: string;
      error: string;
    }
  | {
      type: "agent:pong";
      timestamp: string;
    };

export type HubToAgentWsMessage =
  | {
      type: "hub:registered";
      acceptedAgents: string[];
      uiManagedAgents: AgentRecord[];
      serverTime: string;
    }
  | {
      type: "hub:sync_agent";
      action: "upsert" | "delete";
      agentSlug: string;
      agent?: AgentRecord;
    }
  | {
      type: "hub:dispatch_task";
      agentConfig: AgentRecord;
      task: TaskRecord;
      messages: TaskMessageRecord[];
      resolvedApprovals: ApprovalRecord[];
      kpis: BusinessKpiRecord[];
      dataSources: DataSourceRecord[];
    }
  | {
      type: "hub:ping";
      timestamp: string;
    };

// ============================================================================
// Luồng sự kiện Real-time từ Hub -> Giao diện Web Dashboard
// ============================================================================

export type HubUiWsEvent =
  | { type: "snapshot:updated" }
  | { type: "agents:updated"; agents: AgentRecord[] }
  | { type: "datasources:updated"; dataSources: DataSourceRecord[] }
  | { type: "task:updated"; task: TaskRecord }
  | { type: "task:delta"; taskId: string; agentSlug: string; delta: string }
  | { type: "message:created"; message: TaskMessageRecord }
  | { type: "approval:updated"; approval: ApprovalRecord }
  | { type: "routine:updated"; routine: RoutineRecord };
