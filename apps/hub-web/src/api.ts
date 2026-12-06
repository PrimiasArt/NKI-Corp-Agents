import type {
  AgentRecord,
  ApprovalRecord,
  BusinessKpiRecord,
  CreateDataSourceInput,
  CreateTaskInput,
  DataSourceRecord,
  HubOverviewSnapshot,
  ResolveApprovalInput,
  RoutineRecord,
  TaskMessageRecord,
  TaskRecord,
  UpsertAgentUiInput,
} from "@nki/protocol";

export interface CatalogPayload {
  materials3d: Array<{
    code: string;
    name: string;
    technology: string;
    pricePerGramVnd: number;
    machineRatePerHourVnd: number;
    heatResistanceC: number;
    bestFor: string;
  }>;
  parts3d: Array<{
    sku: string;
    name: string;
    compatiblePrinters: string[];
    priceVnd: number;
    stockQty: number;
    minAlertQty: number;
  }>;
  fnbMenu: Array<{
    code: string;
    name: string;
    category: string;
    priceVnd: number;
    requiresSeparateIceFarDelivery: boolean;
    highlights: string;
  }>;
  escalationGates: Record<
    string,
    { code: string; number: number; label: string; severity: string }
  >;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const hubApi = {
  getOverview: () => requestJson<HubOverviewSnapshot>("/api/overview"),
  getCatalog: () => requestJson<CatalogPayload>("/api/catalog"),

  // Agents CRUD (Web UI)
  createAgent: (input: UpsertAgentUiInput) =>
    requestJson<AgentRecord>("/api/agents", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateAgent: (slug: string, input: UpsertAgentUiInput) =>
    requestJson<AgentRecord>(`/api/agents/${slug}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  deleteAgent: (slug: string) =>
    requestJson<{ deleted: boolean }>(`/api/agents/${slug}`, {
      method: "DELETE",
    }),

  // Real Data Sources & Webhooks
  getDataSources: () => requestJson<DataSourceRecord[]>("/api/data-sources"),
  createDataSource: (input: CreateDataSourceInput) =>
    requestJson<DataSourceRecord>("/api/data-sources", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  syncDataSource: (id: string) =>
    requestJson<DataSourceRecord>(`/api/data-sources/${id}/sync`, {
      method: "POST",
    }),
  deleteDataSource: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/data-sources/${id}`, {
      method: "DELETE",
    }),
  sendTestWebhook: (slug: string, payload: Record<string, unknown>) =>
    requestJson<{ received: boolean; triggeredTaskId: string | null }>(
      `/api/webhooks/${slug}`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  // KPIs
  updateKpi: (
    businessLine: "fnb" | "printing_3d",
    patch: Partial<
      Pick<
        BusinessKpiRecord,
        "ordersAchieved" | "ordersTarget" | "adSpendVnd" | "adBudgetVnd" | "paceStatus"
      >
    >,
  ) =>
    requestJson<BusinessKpiRecord>(`/api/kpis/${businessLine}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  // Tasks, Approvals & Routines
  getTasks: () => requestJson<TaskRecord[]>("/api/tasks"),
  getTaskDetail: (id: string) =>
    requestJson<{
      task: TaskRecord;
      messages: TaskMessageRecord[];
      approvals: ApprovalRecord[];
    }>(`/api/tasks/${id}`),
  createTask: (input: CreateTaskInput) =>
    requestJson<TaskRecord>("/api/tasks", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  sendTaskMessage: (taskId: string, content: string) =>
    requestJson<TaskRecord>(`/api/tasks/${taskId}/messages`, {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  getApprovals: () => requestJson<ApprovalRecord[]>("/api/approvals"),
  resolveApproval: (id: string, input: ResolveApprovalInput) =>
    requestJson<ApprovalRecord>(`/api/approvals/${id}/resolve`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  getRoutines: () => requestJson<RoutineRecord[]>("/api/routines"),
  toggleRoutine: (id: string, enabled: boolean) =>
    requestJson<RoutineRecord>(`/api/routines/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
  runRoutineNow: (id: string) =>
    requestJson<{ routine: RoutineRecord; task: TaskRecord }>(
      `/api/routines/${id}/run`,
      { method: "POST" },
    ),
};
