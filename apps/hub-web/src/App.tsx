import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AVAILABLE_AGENT_TOOLS,
  BUSINESS_LINE_LABELS,
  DATA_SOURCE_TYPE_LABELS,
  DEPARTMENT_LABELS,
  type AgentRecord,
  type ApprovalRecord,
  type BusinessKpiRecord,
  type BusinessLine,
  type DataSourceRecord,
  type DataSourceSyncTarget,
  type DataSourceType,
  type DepartmentId,
  type HubOverviewSnapshot,
  type HubUiWsEvent,
  type RoutineRecord,
  type TaskMessageRecord,
  type TaskPriority,
  type TaskRecord,
} from "@nki/protocol";
import { hubApi, type CatalogPayload } from "./api.js";

type NavTab =
  | "morning"
  | "approvals"
  | "workspace"
  | "org"
  | "datasources"
  | "routines";

const STATUS_LABELS: Record<TaskRecord["status"], string> = {
  queued: "Đang xếp hàng",
  running: "Đang xử lý...",
  awaiting_approval: "Chờ Sếp duyệt",
  completed: "Hoàn thành",
  failed: "Lỗi thực thi",
};

function slugifyVi(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("morning");
  const [overview, setOverview] = useState<HubOverviewSnapshot | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [routines, setRoutines] = useState<RoutineRecord[]>([]);
  const [dataSources, setDataSources] = useState<DataSourceRecord[]>([]);
  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [syncingSourceId, setSyncingSourceId] = useState<string | null>(null);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedMessages, setSelectedMessages] = useState<TaskMessageRecord[]>(
    [],
  );
  const [streamingText, setStreamingText] = useState<Record<string, string>>(
    {},
  );
  const [replyInput, setReplyInput] = useState("");

  // Native <dialog> refs (Modern Web Guidance compliant)
  const newTaskDialogRef = useRef<HTMLDialogElement | null>(null);
  const approvalDialogRef = useRef<HTMLDialogElement | null>(null);
  const agentBuilderDialogRef = useRef<HTMLDialogElement | null>(null);
  const dataSourceDialogRef = useRef<HTMLDialogElement | null>(null);
  const kpiDialogRef = useRef<HTMLDialogElement | null>(null);

  const newTaskTitleId = useId();
  const approvalDialogTitleId = useId();
  const agentDialogTitleId = useId();
  const dataSourceDialogTitleId = useId();
  const kpiDialogTitleId = useId();
  const kpiTableCaptionId = useId();
  const partsTableCaptionId = useId();

  // Form state: Giao việc mới
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDesc, setNewTaskDesc] = useState("");
  const [newTaskAgent, setNewTaskAgent] = useState("cmo");
  const [newTaskLine, setNewTaskLine] = useState<BusinessLine>("shared");
  const [newTaskPriority, setNewTaskPriority] =
    useState<TaskPriority>("normal");

  // Form state: Duyệt 8 điểm dừng
  const [activeApproval, setActiveApproval] = useState<ApprovalRecord | null>(
    null,
  );
  const [reviewerNote, setReviewerNote] = useState("");

  // Form state: Tạo / Chỉnh sửa Agent trực tiếp trên Web UI
  const [editingAgentMode, setEditingAgentMode] = useState<"create" | "edit">(
    "create",
  );
  const [agName, setAgName] = useState("");
  const [agSlug, setAgSlug] = useState("");
  const [agTitle, setAgTitle] = useState("");
  const [agEmoji, setAgEmoji] = useState("🤖");
  const [agDept, setAgDept] = useState<DepartmentId>("custom");
  const [agLine, setAgLine] = useState<BusinessLine>("shared");
  const [agReportsTo, setAgReportsTo] = useState("ceo");
  const [agModel, setAgModel] = useState("gemini-4-hydrogen");
  const [agDesc, setAgDesc] = useState("");
  const [agPrompt, setAgPrompt] = useState("");
  const [agTools, setAgTools] = useState<string[]>([
    "fetch_live_url",
    "query_data_source",
    "read_nki_knowledge",
    "request_boss_approval",
  ]);

  // Form state: Kết nối Nguồn Dữ Liệu Thật
  const [dsName, setDsName] = useState("");
  const [dsSlug, setDsSlug] = useState("");
  const [dsType, setDsType] = useState<DataSourceType>("google_sheets_csv");
  const [dsLine, setDsLine] = useState<BusinessLine>("shared");
  const [dsUrl, setDsUrl] = useState("");
  const [dsMethod, setDsMethod] = useState<"GET" | "POST">("GET");
  const [dsHeaders, setDsHeaders] = useState("{}");
  const [dsSyncTarget, setDsSyncTarget] =
    useState<DataSourceSyncTarget>("none");
  const [dsTriggerAgent, setDsTriggerAgent] = useState("");

  // Form state: Cập nhật KPI thực tế nhanh
  const [editingKpi, setEditingKpi] = useState<BusinessKpiRecord | null>(null);
  const [kpiOrders, setKpiOrders] = useState(0);
  const [kpiTarget, setKpiTarget] = useState(0);
  const [kpiSpend, setKpiSpend] = useState(0);
  const [kpiBudget, setKpiBudget] = useState(0);
  const [kpiPace, setKpiPace] = useState("");

  const refreshAll = useCallback(async () => {
    try {
      const [ov, tList, apList, rList, dsList, cat] = await Promise.all([
        hubApi.getOverview(),
        hubApi.getTasks(),
        hubApi.getApprovals(),
        hubApi.getRoutines(),
        hubApi.getDataSources(),
        hubApi.getCatalog(),
      ]);
      setOverview(ov);
      setTasks(tList);
      setApprovals(apList);
      setRoutines(rList);
      setDataSources(dsList);
      setCatalog(cat);
      setErrorBanner(null);
      setSelectedTaskId((prev) => prev ?? tList[0]?.id ?? null);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Không thể kết nối NKI Corp Hub: ${err.message}`
          : "Lỗi kết nối Hub",
      );
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!selectedTaskId) {
      setSelectedMessages([]);
      return;
    }
    void hubApi
      .getTaskDetail(selectedTaskId)
      .then((detail) => {
        setSelectedMessages(detail.messages);
      })
      .catch(() => {});
  }, [selectedTaskId]);

  // WebSocket Real-time Subscriptions
  useEffect(() => {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/ws/ui`;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (ev) => {
        try {
          const event = JSON.parse(String(ev.data)) as HubUiWsEvent;
          if (event.type === "agents:updated") {
            setOverview((prev) =>
              prev ? { ...prev, agents: event.agents } : prev,
            );
          } else if (event.type === "datasources:updated") {
            setDataSources(event.dataSources);
            void hubApi.getOverview().then(setOverview).catch(() => {});
          } else if (event.type === "task:updated") {
            setTasks((prev) => {
              const exists = prev.some((t) => t.id === event.task.id);
              return exists
                ? prev.map((t) => (t.id === event.task.id ? event.task : t))
                : [event.task, ...prev];
            });
            if (
              event.task.status === "completed" ||
              event.task.status === "awaiting_approval" ||
              event.task.status === "failed"
            ) {
              setStreamingText((prev) => {
                const copy = { ...prev };
                delete copy[event.task.id];
                return copy;
              });
            }
            void hubApi.getOverview().then(setOverview).catch(() => {});
          } else if (event.type === "task:delta") {
            setStreamingText((prev) => ({
              ...prev,
              [event.taskId]: (prev[event.taskId] ?? "") + event.delta,
            }));
          } else if (event.type === "message:created") {
            setSelectedTaskId((currentId) => {
              if (currentId === event.message.taskId) {
                setSelectedMessages((prev) =>
                  prev.some((m) => m.id === event.message.id)
                    ? prev
                    : [...prev, event.message],
                );
              }
              return currentId;
            });
          } else if (event.type === "approval:updated") {
            setApprovals((prev) => {
              const exists = prev.some((a) => a.id === event.approval.id);
              return exists
                ? prev.map((a) =>
                    a.id === event.approval.id ? event.approval : a,
                  )
                : [event.approval, ...prev];
            });
            void hubApi.getOverview().then(setOverview).catch(() => {});
          } else if (event.type === "routine:updated") {
            setRoutines((prev) => {
              const exists = prev.some((r) => r.id === event.routine.id);
              return exists
                ? prev.map((r) => (r.id === event.routine.id ? event.routine : r))
                : [...prev, event.routine];
            });
          } else if (event.type === "snapshot:updated") {
            void refreshAll();
          }
        } catch {
          // ignore malformed frame
        }
      };
      ws.onclose = () => {
        if (!closed) timer = setTimeout(connect, 2500);
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, [refreshAll]);

  // Reset dialog.returnValue on close per modern-web-guidance `dialog` rule
  useEffect(() => {
    const dialogs = [
      newTaskDialogRef.current,
      approvalDialogRef.current,
      agentBuilderDialogRef.current,
      dataSourceDialogRef.current,
      kpiDialogRef.current,
    ];
    const resetReturnVal = (e: Event) => {
      (e.currentTarget as HTMLDialogElement).returnValue = "";
    };
    for (const d of dialogs) d?.addEventListener("close", resetReturnVal);
    return () => {
      for (const d of dialogs) d?.removeEventListener("close", resetReturnVal);
    };
  }, []);

  const openNewTaskModal = (defaultAgentSlug?: string, defaultTitle?: string, defaultDesc?: string) => {
    if (defaultAgentSlug) setNewTaskAgent(defaultAgentSlug);
    if (defaultTitle !== undefined) setNewTaskTitle(defaultTitle);
    if (defaultDesc !== undefined) setNewTaskDesc(defaultDesc);
    newTaskDialogRef.current?.showModal();
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !newTaskDesc.trim()) return;
    const created = await hubApi.createTask({
      title: newTaskTitle.trim(),
      description: newTaskDesc.trim(),
      assignedAgentSlug: newTaskAgent,
      businessLine: newTaskLine,
      priority: newTaskPriority,
    });
    newTaskDialogRef.current?.close();
    setNewTaskTitle("");
    setNewTaskDesc("");
    setSelectedTaskId(created.id);
    setActiveTab("workspace");
  };

  const handleQuickScenario = async (preset: {
    title: string;
    description: string;
    assignedAgentSlug: string;
    businessLine: BusinessLine;
  }) => {
    const created = await hubApi.createTask({
      ...preset,
      priority: "high",
    });
    setSelectedTaskId(created.id);
    setActiveTab("workspace");
  };

  const handleSendFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTaskId || !replyInput.trim()) return;
    const content = replyInput.trim();
    setReplyInput("");
    await hubApi.sendTaskMessage(selectedTaskId, content);
  };

  const openApprovalModal = (approval: ApprovalRecord) => {
    setActiveApproval(approval);
    setReviewerNote("");
    approvalDialogRef.current?.showModal();
  };

  const submitApprovalDecision = async (decision: "approved" | "rejected") => {
    if (!activeApproval) return;
    await hubApi.resolveApproval(activeApproval.id, {
      decision,
      reviewerNote: reviewerNote.trim(),
    });
    approvalDialogRef.current?.close();
    setActiveApproval(null);
  };

  // Mở modal Tạo hoặc Chỉnh sửa Agent trực tiếp trên Web UI
  const openCreateAgentModal = () => {
    setEditingAgentMode("create");
    setAgName("");
    setAgSlug("");
    setAgTitle("");
    setAgEmoji("🤖");
    setAgDept("custom");
    setAgLine("shared");
    setAgReportsTo("ceo");
    setAgModel("gemini-4-hydrogen");
    setAgDesc("");
    setAgPrompt(
      "Bạn là chuyên viên AI của NKI Corp.\nNhiệm vụ của bạn:\n1. Đọc dữ liệu thật từ nguồn đã kết nối (query_data_source) hoặc đọc link trực tiếp (fetch_live_url).\n2. Phân tích số liệu chính xác, ngắn gọn, dễ hành động.\n3. Trình Sếp duyệt qua request_boss_approval nếu liên quan đến ngân sách, giá bán hoặc khiếu nại.",
    );
    setAgTools([
      "fetch_live_url",
      "query_data_source",
      "read_nki_knowledge",
      "request_boss_approval",
    ]);
    agentBuilderDialogRef.current?.showModal();
  };

  const openEditAgentModal = (agent: AgentRecord) => {
    setEditingAgentMode("edit");
    setAgName(agent.name);
    setAgSlug(agent.slug);
    setAgTitle(agent.title);
    setAgEmoji(agent.avatarEmoji);
    setAgDept(agent.department);
    setAgLine(agent.businessLine);
    setAgReportsTo(agent.reportsTo);
    setAgModel(agent.model);
    setAgDesc(agent.description);
    setAgPrompt(
      agent.systemPrompt ||
        `Bạn là ${agent.name} (${agent.title}) thuộc NKI Corp. Hãy thực hiện nhiệm vụ chuyên môn chính xác và tuân thủ 8 cổng phê duyệt.`,
    );
    setAgTools(agent.tools);
    agentBuilderDialogRef.current?.showModal();
  };

  const toggleAgentTool = (toolName: string) => {
    setAgTools((prev) =>
      prev.includes(toolName)
        ? prev.filter((t) => t !== toolName)
        : [...prev, toolName],
    );
  };

  const handleSaveAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        slug: agSlug.trim(),
        name: agName.trim(),
        title: agTitle.trim(),
        avatarEmoji: agEmoji.trim() || "🤖",
        department: agDept,
        businessLine: agLine,
        reportsTo: agReportsTo.trim() || "ceo",
        model: agModel,
        description: agDesc.trim(),
        systemPrompt: agPrompt.trim(),
        tools: agTools,
      };
      if (editingAgentMode === "create") {
        await hubApi.createAgent(payload);
      } else {
        await hubApi.updateAgent(payload.slug, payload);
      }
      agentBuilderDialogRef.current?.close();
      await refreshAll();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Không thể lưu cấu hình Agent",
      );
    }
  };

  const handleDeleteAgent = async (slug: string, name: string) => {
    if (!window.confirm(`Bạn có chắc muốn xóa Agent "${name}" (${slug})?`)) {
      return;
    }
    await hubApi.deleteAgent(slug);
    await refreshAll();
  };

  // Mở modal Kết nối Nguồn Dữ Liệu Thật
  const openCreateDataSourceModal = () => {
    setDsName("");
    setDsSlug("");
    setDsType("google_sheets_csv");
    setDsLine("shared");
    setDsUrl("");
    setDsMethod("GET");
    setDsHeaders("{}");
    setDsSyncTarget("none");
    setDsTriggerAgent("");
    dataSourceDialogRef.current?.showModal();
  };

  const handleCreateDataSource = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await hubApi.createDataSource({
        slug: dsSlug.trim(),
        name: dsName.trim(),
        sourceType: dsType,
        businessLine: dsLine,
        url: dsUrl.trim(),
        method: dsMethod,
        headersJson: dsHeaders.trim() || "{}",
        syncTarget: dsSyncTarget,
        triggerAgentSlug: dsTriggerAgent || null,
        enabled: true,
      });
      dataSourceDialogRef.current?.close();
      await refreshAll();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Lỗi kết nối nguồn dữ liệu",
      );
    }
  };

  const handleSyncSourceNow = async (id: string) => {
    setSyncingSourceId(id);
    try {
      await hubApi.syncDataSource(id);
      await refreshAll();
    } finally {
      setSyncingSourceId(null);
    }
  };

  const openEditKpiModal = (kpi: BusinessKpiRecord) => {
    setEditingKpi(kpi);
    setKpiOrders(kpi.ordersAchieved);
    setKpiTarget(kpi.ordersTarget);
    setKpiSpend(kpi.adSpendVnd);
    setKpiBudget(kpi.adBudgetVnd);
    setKpiPace(kpi.paceStatus);
    kpiDialogRef.current?.showModal();
  };

  const handleSaveKpi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingKpi) return;
    await hubApi.updateKpi(editingKpi.businessLine, {
      ordersAchieved: kpiOrders,
      ordersTarget: kpiTarget,
      adSpendVnd: kpiSpend,
      adBudgetVnd: kpiBudget,
      paceStatus: kpiPace,
    });
    kpiDialogRef.current?.close();
    await refreshAll();
  };

  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const agents = overview?.agents ?? [];
  const onlineCount = agents.filter((a) => a.status !== "offline").length;
  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? null;
  const hubBaseUrl = overview?.hubPublicUrl ?? "http://127.0.0.1:3200";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-box">
          <div className="brand-mark">NKI</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "1rem" }}>NKI Corp Hub</div>
            <div style={{ fontSize: "0.78rem", color: "#94a3b8" }}>
              F&B Trà Thái · Kỹ Thuật 3D
            </div>
          </div>
        </div>

        <nav className="nav-list" aria-label="Điều hướng Trung tâm NKI">
          <button
            type="button"
            className={`nav-btn ${activeTab === "morning" ? "active" : ""}`}
            onClick={() => setActiveTab("morning")}
          >
            <span>🌅 Báo Cáo Sáng 8:00</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === "approvals" ? "active" : ""}`}
            onClick={() => setActiveTab("approvals")}
          >
            <span>🛑 Cần Sếp Duyệt</span>
            {pendingApprovals.length > 0 && (
              <span className="badge-count">{pendingApprovals.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === "workspace" ? "active" : ""}`}
            onClick={() => setActiveTab("workspace")}
          >
            <span>💬 Giao Việc & Trực Chiến</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === "org" ? "active" : ""}`}
            onClick={() => setActiveTab("org")}
          >
            <span>🏛️ Sơ Đồ & Tạo Agent</span>
            <span style={{ fontSize: "0.75rem", opacity: 0.8 }}>
              {onlineCount}/{agents.length}
            </span>
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === "datasources" ? "active" : ""}`}
            onClick={() => setActiveTab("datasources")}
          >
            <span>🔌 Nguồn Dữ Liệu Thật</span>
            <span style={{ fontSize: "0.75rem", opacity: 0.8 }}>
              {dataSources.length}
            </span>
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === "routines" ? "active" : ""}`}
            onClick={() => setActiveTab("routines")}
          >
            <span>⏰ Lịch Tự Động & Kho</span>
          </button>
        </nav>

        <div
          style={{
            marginBlockStart: "auto",
            padding: "0.85rem",
            borderRadius: "10px",
            background: "rgba(255,255,255,0.06)",
            fontSize: "0.8rem",
            color: "#cbd5e1",
          }}
        >
          <div style={{ fontWeight: 600, marginBlockEnd: "0.25rem" }}>
            Trạng thái AI Engine
          </div>
          <div>
            {overview?.geminiConfigured
              ? "🟢 Gemini 4 Live API đã kích hoạt"
              : "🟡 Chế độ Định lượng & Dữ liệu Thật (Chưa điền GEMINI_API_KEY)"}
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <h1 style={{ margin: 0, fontSize: "1.45rem" }}>
              {activeTab === "morning" &&
                "NKI Morning Page — Bức Tranh Điều Hành"}
              {activeTab === "approvals" &&
                "Hộp Thư Kiểm Duyệt — 8 Điểm Dừng Bắt Buộc"}
              {activeTab === "workspace" &&
                "Không Gian Giao Việc & Theo Dõi Agent Trực Tiếp"}
              {activeTab === "org" &&
                "Sơ Đồ Tổ Chức & Trình Tạo Agent Không Cần Code"}
              {activeTab === "datasources" &&
                "Kết Nối Nguồn Dữ Liệu Thật (Google Sheets · URL · API · Webhook)"}
              {activeTab === "routines" &&
                "Lịch Chạy Định Kỳ (Cron) & Danh Mục Nghiệp Vụ"}
            </h1>
            <div style={{ fontSize: "0.86rem", color: "var(--text-muted)" }}>
              Trung tâm điều phối tập trung toàn bộ Automation Agents của NKI Corp
            </div>
          </div>

          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn"
              onClick={openCreateDataSourceModal}
            >
              🔌 Nối Dữ Liệu Thật
            </button>
            <button
              type="button"
              className="btn"
              onClick={openCreateAgentModal}
            >
              🤖 Tạo Agent Mới
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openNewTaskModal()}
            >
              ➕ Giao Việc Cho Agent
            </button>
          </div>
        </header>

        {errorBanner && (
          <div
            className="card"
            style={{
              borderColor: "#fca5a5",
              background: "#fef2f2",
              color: "#991b1b",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>{errorBanner}</span>
            <button
              type="button"
              className="btn"
              onClick={() => setErrorBanner(null)}
            >
              Đóng
            </button>
          </div>
        )}

        {/* TAB 1: MORNING PAGE */}
        {activeTab === "morning" && (
          <>
            <div className="grid-3">
              <div className="card">
                <div style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
                  Nhân sự AI & Nguồn Dữ Liệu
                </div>
                <div style={{ fontSize: "1.8rem", fontWeight: 800 }}>
                  {onlineCount}/{agents.length} Agents · {dataSources.length} Nguồn
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ marginBlockStart: "0.35rem", padding: "0.3rem 0.65rem" }}
                  onClick={() => setActiveTab("datasources")}
                >
                  Cấu hình Google Sheets / URL →
                </button>
              </div>
              <div className="card">
                <div style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
                  Quyết định Cần Sếp Duyệt Hôm Nay
                </div>
                <div
                  style={{
                    fontSize: "1.8rem",
                    fontWeight: 800,
                    color:
                      pendingApprovals.length > 0
                        ? "var(--rose)"
                        : "var(--emerald)",
                  }}
                >
                  {pendingApprovals.length} mục
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ marginBlockStart: "0.35rem", padding: "0.3rem 0.65rem" }}
                  onClick={() => setActiveTab("approvals")}
                >
                  Mở hộp duyệt →
                </button>
              </div>
              <div className="card">
                <div style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
                  Tác vụ Nhanh Báo Cáo 8:00 AM
                </div>
                <div style={{ marginBlock: "0.45rem", fontSize: "0.88rem" }}>
                  Yêu cầu <code>morning-report</code> tổng hợp ngay số liệu mới
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    void handleQuickScenario({
                      title: "Tổng hợp NKI Morning Page từ dữ liệu hiện tại",
                      description:
                        "Đọc KPI hiện tại và các nguồn dữ liệu đã nối của mảng F&B và Kỹ thuật 3D, xuất báo cáo Morning Page 1 trang kèm đề xuất tối ưu ngân sách hôm nay.",
                      assignedAgentSlug: "morning-report",
                      businessLine: "shared",
                    })
                  }
                >
                  ⚡ Xuất Morning Report Ngay
                </button>
              </div>
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby={kpiTableCaptionId}
              className="table-wrapper card"
              style={{ padding: 0 }}
            >
              <table
                className="data-table"
                style={
                  {
                    "--label-2": '"Đơn đạt được"',
                    "--label-3": '"Chi tiêu Ads"',
                    "--label-4": '"CPA Thực tế"',
                    "--label-5": '"Thao tác"',
                  } as React.CSSProperties
                }
              >
                <caption id={kpiTableCaptionId}>
                  1. Bức Tranh Mục Tiêu Tháng (Có thể đồng bộ tự động từ Google Sheets / Webhook hoặc sửa trực tiếp)
                </caption>
                <thead>
                  <tr>
                    <th>Mảng Kinh Doanh</th>
                    <th>Đơn Đạt Được / Mục Tiêu</th>
                    <th>Chi Tiêu Ads Lũy Kế</th>
                    <th>Chi Phí / Đơn (CPA)</th>
                    <th>Nhịp Độ & Cập Nhật</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.kpis ?? []).map((kpi) => {
                    const pct = Math.min(
                      100,
                      Math.round(
                        (kpi.ordersAchieved / Math.max(1, kpi.ordersTarget)) * 100,
                      ),
                    );
                    return (
                      <tr key={kpi.businessLine}>
                        <th>{kpi.label}</th>
                        <td>
                          <strong>
                            {kpi.ordersAchieved} / {kpi.ordersTarget}
                          </strong>{" "}
                          đơn ({pct}%)
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{ inlineSize: `${pct}%` }}
                            />
                          </div>
                        </td>
                        <td>
                          {kpi.adSpendVnd.toLocaleString("vi-VN")}đ /{" "}
                          {kpi.adBudgetVnd.toLocaleString("vi-VN")}đ
                        </td>
                        <td>
                          <strong>{kpi.cpaVnd.toLocaleString("vi-VN")}đ/đơn</strong>
                        </td>
                        <td>
                          <div
                            style={{
                              display: "flex",
                              gap: "0.5rem",
                              alignItems: "center",
                            }}
                          >
                            <span className="pill pill-online">
                              {kpi.paceStatus}
                            </span>
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: "0.25rem 0.55rem", fontSize: "0.78rem" }}
                              onClick={() => openEditKpiModal(kpi)}
                            >
                              ✏️ Sửa số thật
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="card">
              <h2 style={{ marginBlockStart: 0, fontSize: "1.1rem" }}>
                2. Đề Xuất Tối Ưu Lợi Nhuận (Profit Loop Proposals)
              </h2>
              <div className="grid-3">
                {(overview?.proposals ?? []).map((p) => (
                  <div
                    key={p.id}
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: "10px",
                      padding: "1rem",
                      background:
                        p.actionType === "kill_loser" ? "#fff1f2" : "#f0fdf4",
                    }}
                  >
                    <span
                      className={`pill ${p.actionType === "kill_loser" ? "pill-critical" : "pill-online"}`}
                    >
                      {p.actionType === "kill_loser"
                        ? "🛑 CẮT LỖ (KILL LOSER)"
                        : "🚀 NHÂN BẢN THẮNG (+20%)"}
                    </span>
                    <div
                      style={{
                        fontWeight: 700,
                        marginBlock: "0.5rem 0.35rem",
                        fontSize: "0.95rem",
                      }}
                    >
                      {p.title}
                    </div>
                    <div
                      style={{
                        fontSize: "0.84rem",
                        color: "var(--text-secondary)",
                        marginBlockEnd: "0.4rem",
                      }}
                    >
                      <strong>Số liệu:</strong> {p.metricEvidence}
                    </div>
                    <div style={{ fontSize: "0.84rem" }}>
                      <strong>Hành động:</strong> {p.recommendation}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* TAB 2: 8-GATE APPROVALS */}
        {activeTab === "approvals" && (
          <div className="grid-2">
            {approvals.map((ap) => {
              const gateInfo = catalog?.escalationGates?.[ap.gateCode];
              return (
                <div key={ap.id} className="card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: "0.5rem",
                      marginBlockEnd: "0.5rem",
                    }}
                  >
                    <span
                      className={`pill ${ap.status === "pending" ? "pill-critical" : ap.status === "approved" ? "pill-online" : "pill-offline"}`}
                    >
                      {ap.status === "pending"
                        ? "⏳ CHỜ SẾP DUYỆT"
                        : ap.status === "approved"
                          ? "✅ ĐÃ PHÊ DUYỆT"
                          : "⛔ ĐÃ TỪ CHỐI"}
                    </span>
                    <span className="pill">
                      Cổng #{gateInfo?.number ?? "?"}: {ap.gateCode}
                    </span>
                  </div>

                  <h3 style={{ margin: "0.4rem 0", fontSize: "1.02rem" }}>
                    {ap.title}
                  </h3>
                  <p
                    style={{
                      fontSize: "0.88rem",
                      color: "var(--text-secondary)",
                      margin: "0.4rem 0",
                    }}
                  >
                    {ap.summary}
                  </p>
                  <div
                    style={{
                      background: "var(--bg-subtle)",
                      padding: "0.65rem 0.8rem",
                      borderRadius: "8px",
                      fontSize: "0.85rem",
                      marginBlock: "0.6rem",
                    }}
                  >
                    <strong>Đề xuất từ `{ap.agentSlug}`:</strong> {ap.proposedAction}
                  </div>

                  {ap.reviewerNote && (
                    <div
                      style={{
                        fontSize: "0.84rem",
                        color: "var(--brand-dark)",
                        marginBlockEnd: "0.6rem",
                      }}
                    >
                      <strong>Chỉ đạo của Sếp:</strong> {ap.reviewerNote}
                    </div>
                  )}

                  {ap.status === "pending" && (
                    <div style={{ display: "flex", gap: "0.6rem" }}>
                      <button
                        type="button"
                        className="btn btn-success"
                        onClick={() => openApprovalModal(ap)}
                      >
                        ✅ Xem xét & Ra Quyết Định
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* TAB 3: WORKSPACE & REALTIME STREAMING */}
        {activeTab === "workspace" && (
          <>
            <div className="card" style={{ padding: "0.9rem 1.1rem" }}>
              <div
                style={{
                  fontSize: "0.83rem",
                  fontWeight: 700,
                  color: "var(--text-secondary)",
                  marginBlockEnd: "0.5rem",
                }}
              >
                ⚡ Kịch bản Tự động hóa Thực chiến 1-Chạm (Bạn cũng có thể dán trực tiếp link http://... bất kỳ vào đề bài để Agent tự vào đọc!):
              </div>
              <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void handleQuickScenario({
                      title: "Báo giá lô 25 vỏ hộp IoT nhựa PETG 80g",
                      description:
                        "Khách B2B gửi file STL cần in 25 cái vỏ hộp mạch IoT bằng nhựa PETG chịu lực, nặng 80g/cái, kèm hỏi mua thêm 2 tấm PEI nhám Bambu Lab P1S. Tính báo giá chi tiết và kiểm tra kho.",
                      assignedAgentSlug: "quote-3d-engineer",
                      businessLine: "printing_3d",
                    })
                  }
                >
                  🖨️ Báo giá lô 25 sp PETG + Kiểm kho PEI (Kích hoạt Cổng VIP #5)
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void handleQuickScenario({
                      title: "Lên đơn Combo Xế Chiều giao văn phòng 3.5km",
                      description:
                        "Khách văn phòng đặt Combo trà sữa Thái + chân gà sả tắc giao xa 3.5km lúc 15h00. Tính tổng đơn và xuất checklist đóng túi đá riêng cho bếp.",
                      assignedAgentSlug: "fnb-order-care",
                      businessLine: "fnb",
                    })
                  }
                >
                  🧋 Lên đơn F&B Giao Xa & Checklist Tách Đá
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    openNewTaskModal(
                      "competitor-radar",
                      "Quét nội dung trực tiếp từ trang Web qua URL",
                      "Hãy truy cập đường link sau và tóm tắt thông tin chính giúp mình: https://example.com",
                    )
                  }
                >
                  🌐 Giao Agent Đọc Thử 1 Trang Web Qua Link URL
                </button>
              </div>
            </div>

            <div className="workspace-split">
              <div
                className="card"
                style={{ overflowY: "auto", maxBlockSize: "680px" }}
              >
                <h3 style={{ marginBlockStart: 0, fontSize: "0.98rem" }}>
                  Danh sách Công việc ({tasks.length})
                </h3>
                {tasks.length === 0 && (
                  <div style={{ color: "var(--text-muted)", fontSize: "0.88rem" }}>
                    Chưa có công việc nào. Hãy bấm 1 kịch bản phía trên hoặc Giao Việc Mới!
                  </div>
                )}
                {tasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`task-item ${selectedTaskId === t.id ? "selected" : ""}`}
                    onClick={() => setSelectedTaskId(t.id)}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "0.4rem",
                        marginBlockEnd: "0.3rem",
                      }}
                    >
                      <span className="pill">{t.assignedAgentSlug}</span>
                      <span
                        className={`pill ${
                          t.status === "completed"
                            ? "pill-online"
                            : t.status === "awaiting_approval"
                              ? "pill-critical"
                              : "pill-busy"
                        }`}
                      >
                        {STATUS_LABELS[t.status]}
                      </span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>
                      {t.title}
                    </div>
                    {t.resultSummary && (
                      <div
                        style={{
                          fontSize: "0.78rem",
                          color: "var(--text-muted)",
                          marginBlockStart: "0.25rem",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {t.resultSummary}
                      </div>
                    )}
                  </button>
                ))}
              </div>

              <div
                className="card"
                style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}
              >
                {!selectedTask ? (
                  <div style={{ color: "var(--text-muted)" }}>
                    Chọn một công việc bên trái để xem luồng thực thi trực tiếp.
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        borderBlockEnd: "1px solid var(--border)",
                        paddingBlockEnd: "0.75rem",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          gap: "0.5rem",
                          alignItems: "center",
                          flexWrap: "wrap",
                        }}
                      >
                        <span className="pill pill-online">
                          Agent: {selectedTask.assignedAgentSlug}
                        </span>
                        <span className="pill">
                          {BUSINESS_LINE_LABELS[selectedTask.businessLine]}
                        </span>
                        <span className="pill">
                          {STATUS_LABELS[selectedTask.status]}
                        </span>
                      </div>
                      <h2 style={{ margin: "0.45rem 0 0", fontSize: "1.15rem" }}>
                        {selectedTask.title}
                      </h2>
                    </div>

                    <div className="message-feed">
                      {selectedMessages.map((m) => (
                        <div key={m.id} className={`msg-bubble ${m.role}`}>
                          <div
                            style={{
                              fontWeight: 700,
                              fontSize: "0.8rem",
                              marginBlockEnd: "0.3rem",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {m.senderName} ·{" "}
                            {new Date(m.createdAt).toLocaleTimeString("vi-VN")}
                          </div>
                          <div>{m.content}</div>
                          {m.toolPayloadJson && (
                            <details style={{ marginBlockStart: "0.35rem" }}>
                              <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                                Xem dữ liệu JSON công cụ `{m.toolName}`
                              </summary>
                              <pre
                                style={{
                                  overflowX: "auto",
                                  background: "#0f172a",
                                  color: "#e2e8f0",
                                  padding: "0.6rem",
                                  borderRadius: "6px",
                                  fontSize: "0.76rem",
                                }}
                              >
                                {JSON.stringify(
                                  JSON.parse(m.toolPayloadJson),
                                  null,
                                  2,
                                )}
                              </pre>
                            </details>
                          )}
                        </div>
                      ))}

                      {streamingText[selectedTask.id] && (
                        <div className="msg-bubble agent">
                          <div
                            style={{
                              fontWeight: 700,
                              fontSize: "0.8rem",
                              color: "var(--brand)",
                            }}
                          >
                            ⚡ Đang truyền trực tiếp từ `{selectedTask.assignedAgentSlug}`...
                          </div>
                          <div>{streamingText[selectedTask.id]}</div>
                        </div>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => void handleSendFollowUp(e)}
                      style={{
                        marginBlockStart: "auto",
                        display: "flex",
                        gap: "0.6rem",
                      }}
                    >
                      <input
                        type="text"
                        value={replyInput}
                        onChange={(e) => setReplyInput(e.target.value)}
                        placeholder="Nhập chỉ đạo tiếp theo hoặc dán thêm link URL để Agent đọc..."
                        aria-label="Tin nhắn chỉ đạo tiếp theo"
                        style={{
                          flex: 1,
                          border: "1px solid #cbd5e1",
                          borderRadius: "8px",
                          padding: "0.6rem 0.85rem",
                          font: "inherit",
                        }}
                      />
                      <button type="submit" className="btn btn-primary">
                        Gửi Chỉ Đạo
                      </button>
                    </form>
                  </>
                )}
              </div>
            </div>
          </>
        )}

        {/* TAB 4: ORG ROSTER & NO-CODE AGENT BUILDER */}
        {activeTab === "org" && (
          <>
            <div
              className="card"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "1rem",
                background: "linear-gradient(135deg, #f0f9ff, #eef2ff)",
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>
                  🤖 Trình Tạo & Chỉnh Sửa Agent Trực Tiếp Trên Giao Diện Web
                </div>
                <div style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
                  Tạo thêm nhân sự AI mới cho bất kỳ phòng ban nào chỉ trong 30 giây — tự động nạp nóng và hiện Trực tuyến ngay lập tức mà không cần chạm vào code.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={openCreateAgentModal}
              >
                ➕ Tạo Agent Mới Ngay
              </button>
            </div>

            {(
              ["executive", "marketing", "operations", "custom"] as DepartmentId[]
            ).map((dept) => {
              const deptAgents = agents.filter((a) => a.department === dept);
              if (deptAgents.length === 0) return null;
              return (
                <section key={dept}>
                  <h2 style={{ fontSize: "1.1rem", marginBlock: "0.25rem 0.75rem" }}>
                    {DEPARTMENT_LABELS[dept]} ({deptAgents.length} Agents)
                  </h2>
                  <div className="grid-3">
                    {deptAgents.map((ag) => (
                      <div key={ag.slug} className="card">
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "0.4rem",
                          }}
                        >
                          <div style={{ fontSize: "1.6rem" }}>{ag.avatarEmoji}</div>
                          <div style={{ display: "flex", gap: "0.35rem" }}>
                            {ag.sourceOrigin === "ui" && (
                              <span className="pill">Tạo trên Web</span>
                            )}
                            <span
                              className={`pill ${
                                ag.status === "online"
                                  ? "pill-online"
                                  : ag.status === "busy"
                                    ? "pill-busy"
                                    : "pill-offline"
                              }`}
                            >
                              {ag.status === "online"
                                ? "🟢 Trực tuyến"
                                : ag.status === "busy"
                                  ? "🟡 Đang chạy"
                                  : "⚪ Ngoại tuyến"}
                            </span>
                          </div>
                        </div>
                        <h3 style={{ margin: "0.5rem 0 0.15rem" }}>{ag.name}</h3>
                        <div
                          style={{
                            fontSize: "0.83rem",
                            color: "var(--text-muted)",
                            marginBlockEnd: "0.5rem",
                          }}
                        >
                          {ag.title} · Slug: <code>{ag.slug}</code> · Cấp trên:{" "}
                          <code>{ag.reportsTo}</code>
                        </div>
                        <p
                          style={{
                            fontSize: "0.87rem",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {ag.description}
                        </p>
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "0.35rem",
                            marginBlock: "0.65rem",
                          }}
                        >
                          {ag.tools.map((tool) => (
                            <span key={tool} className="pill">
                              🛠️ {tool}
                            </span>
                          ))}
                        </div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "0.4rem",
                            flexWrap: "wrap",
                            marginBlockStart: "0.75rem",
                          }}
                        >
                          <div style={{ display: "flex", gap: "0.4rem" }}>
                            <button
                              type="button"
                              className="btn"
                              onClick={() => openEditAgentModal(ag)}
                            >
                              ✏️ Sửa Prompt/Tools
                            </button>
                            {ag.sourceOrigin === "ui" && (
                              <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() =>
                                  void handleDeleteAgent(ag.slug, ag.name)
                                }
                              >
                                🗑️
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => openNewTaskModal(ag.slug)}
                          >
                            Giao việc →
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </>
        )}

        {/* TAB 5: LIVE DATA SOURCES / CONNECTORS */}
        {activeTab === "datasources" && (
          <>
            <div
              className="card"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "1rem",
                background: "linear-gradient(135deg, #ecfdf5, #f0f9ff)",
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>
                  🔌 Trung Tâm Kết Nối Dữ Liệu Thực Tế Của NKI Corp
                </div>
                <div style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
                  Liên kết trực tiếp <strong>Google Sheets</strong> (chế độ Chia sẻ xem / CSV), <strong>Website đối thủ qua URL</strong>, <strong>REST JSON API</strong> (Pancake, KiotViet, Meta Ads) hoặc tạo cổng <strong>Webhook</strong> đẩy đơn tự động. Mọi Agent có gắn công cụ <code>query_data_source</code> sẽ đọc thẳng dữ liệu thật từ đây!
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={openCreateDataSourceModal}
              >
                ➕ Thêm Nguồn Dữ Liệu Thật
              </button>
            </div>

            {dataSources.length === 0 ? (
              <div className="card" style={{ textAlign: "center", padding: "2.5rem" }}>
                <div style={{ fontSize: "2rem", marginBlockEnd: "0.5rem" }}>📡</div>
                <h3 style={{ margin: "0 0 0.4rem" }}>
                  Chưa có nguồn dữ liệu ngoài nào được kết nối
                </h3>
                <p
                  style={{
                    color: "var(--text-secondary)",
                    maxInlineSize: "560px",
                    margin: "0 auto 1rem",
                    fontSize: "0.9rem",
                  }}
                >
                  Bấm nút bên dưới để dán link Google Sheet đơn hàng/bảng giá, link Website cần theo dõi hoặc tạo Webhook nhận đơn tự động.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={openCreateDataSourceModal}
                >
                  🔌 Kết nối Nguồn Đầu Tiên
                </button>
              </div>
            ) : (
              <div className="grid-2">
                {dataSources.map((ds) => (
                  <div key={ds.id} className="card">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <span className="pill">
                        {DATA_SOURCE_TYPE_LABELS[ds.sourceType]}
                      </span>
                      <span
                        className={`pill ${
                          ds.lastStatus === "ok"
                            ? "pill-online"
                            : ds.lastStatus === "error"
                              ? "pill-critical"
                              : "pill-offline"
                        }`}
                      >
                        {ds.lastStatus === "ok"
                          ? `🟢 Đã đồng bộ (${ds.rowCount} mục)`
                          : ds.lastStatus === "error"
                            ? "🔴 Lỗi đồng bộ"
                            : "⏳ Chờ dữ liệu"}
                      </span>
                    </div>

                    <h3 style={{ margin: "0.55rem 0 0.2rem" }}>{ds.name}</h3>
                    <div
                      style={{
                        fontSize: "0.82rem",
                        color: "var(--text-muted)",
                        marginBlockEnd: "0.5rem",
                        wordBreak: "break-all",
                      }}
                    >
                      Slug: <code>{ds.slug}</code> ·{" "}
                      {ds.sourceType === "incoming_webhook" ? (
                        <>
                          Endpoint nhận POST:{" "}
                          <code>
                            {hubBaseUrl}/api/webhooks/{ds.slug}
                          </code>
                        </>
                      ) : (
                        <>
                          URL: <code>{ds.url}</code>
                        </>
                      )}
                    </div>

                    {ds.lastError && (
                      <div
                        style={{
                          padding: "0.55rem 0.75rem",
                          borderRadius: "8px",
                          background: "#fef2f2",
                          color: "#991b1b",
                          fontSize: "0.83rem",
                          marginBlockEnd: "0.6rem",
                        }}
                      >
                        Lỗi: {ds.lastError}
                      </div>
                    )}

                    {ds.cachedPreview && (
                      <div
                        style={{
                          padding: "0.65rem 0.8rem",
                          borderRadius: "8px",
                          background: "var(--bg-subtle)",
                          fontSize: "0.84rem",
                          marginBlockEnd: "0.6rem",
                        }}
                      >
                        <strong>Dữ liệu mới nhất:</strong> {ds.cachedPreview}
                        {ds.cachedDataJson && (
                          <details style={{ marginBlockStart: "0.4rem" }}>
                            <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                              Xem dữ liệu thô đã kéo về
                            </summary>
                            <pre
                              style={{
                                maxBlockSize: "200px",
                                overflow: "auto",
                                background: "#0f172a",
                                color: "#e2e8f0",
                                padding: "0.6rem",
                                borderRadius: "6px",
                                fontSize: "0.75rem",
                              }}
                            >
                              {JSON.stringify(
                                JSON.parse(ds.cachedDataJson),
                                null,
                                2,
                              )}
                            </pre>
                          </details>
                        )}
                      </div>
                    )}

                    <div
                      style={{
                        display: "flex",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                        marginBlockStart: "0.6rem",
                      }}
                    >
                      {ds.sourceType !== "incoming_webhook" ? (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={syncingSourceId === ds.id}
                          onClick={() => void handleSyncSourceNow(ds.id)}
                        >
                          {syncingSourceId === ds.id
                            ? "⏳ Đang kéo dữ liệu..."
                            : "🔄 Đồng Bộ Ngay"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={async () => {
                            await hubApi.sendTestWebhook(ds.slug, {
                              event: "new_order",
                              businessLine:
                                ds.businessLine === "shared"
                                  ? "fnb"
                                  : ds.businessLine,
                              addOrders: 1,
                              customerNote:
                                "Đơn đẩy tự động qua Webhook vào NKI Hub",
                            });
                            await refreshAll();
                          }}
                        >
                          🧪 Bắn Thử Webhook (+1 Đơn Thật)
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          openNewTaskModal(
                            ds.triggerAgentSlug || "morning-report",
                            `Phân tích nguồn dữ liệu '${ds.name}'`,
                            `Hãy dùng công cụ query_data_source đọc dữ liệu mới nhất từ nguồn slug="${ds.slug}" (${ds.name}) và lập báo cáo phân tích chi tiết.`,
                          )
                        }
                      >
                        💬 Giao Agent Phân Tích
                      </button>

                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={async () => {
                          await hubApi.deleteDataSource(ds.id);
                          await refreshAll();
                        }}
                      >
                        🗑️ Xóa
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* TAB 6: ROUTINES & CATALOG */}
        {activeTab === "routines" && (
          <>
            <div className="grid-3">
              {routines.map((rt) => (
                <div key={rt.id} className="card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span className="pill">⏰ {rt.humanSchedule}</span>
                    <span
                      className={`pill ${rt.enabled ? "pill-online" : "pill-offline"}`}
                    >
                      {rt.enabled ? "Đang bật" : "Tạm tắt"}
                    </span>
                  </div>
                  <h3 style={{ margin: "0.55rem 0 0.25rem", fontSize: "1rem" }}>
                    {rt.title}
                  </h3>
                  <div
                    style={{
                      fontSize: "0.82rem",
                      color: "var(--text-muted)",
                      marginBlockEnd: "0.5rem",
                    }}
                  >
                    Phụ trách: <code>{rt.agentSlug}</code> · Cron:{" "}
                    <code>{rt.cronExpr}</code>
                  </div>
                  <p style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
                    {rt.prompt}
                  </p>
                  <div
                    style={{
                      display: "flex",
                      gap: "0.5rem",
                      marginBlockStart: "0.75rem",
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={async () => {
                        const res = await hubApi.runRoutineNow(rt.id);
                        setSelectedTaskId(res.task.id);
                        setActiveTab("workspace");
                      }}
                    >
                      ▶️ Chạy Ngay Bây Giờ
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        void hubApi.toggleRoutine(rt.id, !rt.enabled)
                      }
                    >
                      {rt.enabled ? "Tạm tắt" : "Bật lại"}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby={partsTableCaptionId}
              className="table-wrapper card"
              style={{ padding: 0 }}
            >
              <table
                className="data-table"
                style={
                  {
                    "--label-2": '"Tên Linh Kiện / Nhựa In"',
                    "--label-3": '"Đời Máy Tương Thích"',
                    "--label-4": '"Giá Niêm Yết"',
                    "--label-5": '"Tồn Kho"',
                  } as React.CSSProperties
                }
              >
                <caption id={partsTableCaptionId}>
                  Kho Phụ Linh Kiện & Nhựa In 3D NKI
                </caption>
                <thead>
                  <tr>
                    <th>Mã SKU</th>
                    <th>Tên Linh Kiện / Nhựa In</th>
                    <th>Đời Máy Tương Thích</th>
                    <th>Giá Bán</th>
                    <th>Tồn Kho</th>
                  </tr>
                </thead>
                <tbody>
                  {(catalog?.parts3d ?? []).map((item) => (
                    <tr key={item.sku}>
                      <th>{item.sku}</th>
                      <td>{item.name}</td>
                      <td>{item.compatiblePrinters.join(", ")}</td>
                      <td>{item.priceVnd.toLocaleString("vi-VN")}đ</td>
                      <td>
                        <span
                          className={`pill ${item.stockQty <= item.minAlertQty ? "pill-critical" : "pill-online"}`}
                        >
                          {item.stockQty} cái
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>

      {/* MODAL 1: GIAO VIỆC MỚI */}
      <dialog ref={newTaskDialogRef} aria-labelledby={newTaskTitleId}>
        <h1 id={newTaskTitleId} style={{ margin: 0, fontSize: "1.2rem" }}>
          Giao Việc Mới Cho NKI Agent
        </h1>
        <form onSubmit={(e) => void handleCreateTask(e)}>
          <div className="form-field">
            <label htmlFor="task-title-input">Tiêu đề công việc</label>
            <input
              id="task-title-input"
              type="text"
              autoFocus
              required
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="VD: Đọc bảng giá đối thủ từ link URL và đề xuất gói phản công"
            />
          </div>
          <div className="form-field">
            <label htmlFor="task-agent-select">Chọn Agent thực thi</label>
            <select
              id="task-agent-select"
              value={newTaskAgent}
              onChange={(e) => setNewTaskAgent(e.target.value)}
            >
              {agents.map((a) => (
                <option key={a.slug} value={a.slug}>
                  {a.avatarEmoji} {a.name} — {a.title}
                </option>
              ))}
            </select>
          </div>
          <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="form-field">
              <label htmlFor="task-line-select">Mảng kinh doanh</label>
              <select
                id="task-line-select"
                value={newTaskLine}
                onChange={(e) => setNewTaskLine(e.target.value as BusinessLine)}
              >
                <option value="shared">Liên mảng (Toàn NKI)</option>
                <option value="fnb">F&B: Trà sữa Thái & Ăn vặt</option>
                <option value="printing_3d">Kỹ thuật 3D: In & Linh kiện</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="task-prio-select">Độ ưu tiên</label>
              <select
                id="task-prio-select"
                value={newTaskPriority}
                onChange={(e) =>
                  setNewTaskPriority(e.target.value as TaskPriority)
                }
              >
                <option value="normal">Bình thường</option>
                <option value="high">Cao</option>
                <option value="urgent">Khẩn cấp</option>
              </select>
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="task-desc-input">
              Đề bài & Link dữ liệu (Có thể dán trực tiếp link https://... vào đây)
            </label>
            <textarea
              id="task-desc-input"
              rows={4}
              required
              value={newTaskDesc}
              onChange={(e) => setNewTaskDesc(e.target.value)}
              placeholder="Mô tả chi tiết yêu cầu hoặc dán đường link trang web / Google Sheet cần Agent đọc..."
            />
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: "0.6rem",
              marginBlockStart: "0.5rem",
            }}
          >
            <button
              type="button"
              className="btn"
              onClick={() => newTaskDialogRef.current?.close()}
            >
              Hủy
            </button>
            <button type="submit" className="btn btn-primary">
              🚀 Giao Việc Ngay
            </button>
          </div>
        </form>
      </dialog>

      {/* MODAL 2: PHÊ DUYỆT 8 ĐIỂM DỪNG */}
      <dialog ref={approvalDialogRef} aria-labelledby={approvalDialogTitleId}>
        <h1 id={approvalDialogTitleId} style={{ margin: 0, fontSize: "1.2rem" }}>
          Quyết Định Phê Duyệt Của Ban Giám Đốc
        </h1>
        {activeApproval && (
          <>
            <div
              style={{
                background: "var(--bg-subtle)",
                padding: "0.75rem",
                borderRadius: "8px",
                fontSize: "0.88rem",
              }}
            >
              <div style={{ fontWeight: 700 }}>{activeApproval.title}</div>
              <div style={{ marginBlockStart: "0.3rem" }}>
                {activeApproval.proposedAction}
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="boss-note-input">
                Ghi chú / Chỉ đạo thêm cho `{activeApproval.agentSlug}` (Tùy chọn)
              </label>
              <textarea
                id="boss-note-input"
                rows={3}
                autoFocus
                value={reviewerNote}
                onChange={(e) => setReviewerNote(e.target.value)}
                placeholder="VD: Duyệt triển khai ngay, lưu ý giữ ngân sách test tối đa 150k/ngày..."
              />
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "0.6rem",
              }}
            >
              <button
                type="button"
                className="btn"
                onClick={() => approvalDialogRef.current?.close()}
              >
                Đóng
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void submitApprovalDecision("rejected")}
              >
                ⛔ Từ Chối / Yêu Cầu Sửa
              </button>
              <button
                type="button"
                className="btn btn-success"
                onClick={() => void submitApprovalDecision("approved")}
              >
                ✅ Phê Duyệt (Approve)
              </button>
            </div>
          </>
        )}
      </dialog>

      {/* MODAL 3: TRÌNH TẠO / CHỈNH SỬA AGENT TRỰC TIẾP TRÊN WEB UI */}
      <dialog ref={agentBuilderDialogRef} aria-labelledby={agentDialogTitleId}>
        <h1 id={agentDialogTitleId} style={{ margin: 0, fontSize: "1.2rem" }}>
          {editingAgentMode === "create"
            ? "🤖 Tạo Agent Tự Động Hóa Mới"
            : `✏️ Chỉnh Sửa Cấu Hình Agent: ${agSlug}`}
        </h1>
        <form onSubmit={(e) => void handleSaveAgent(e)}>
          <div className="grid-2" style={{ gridTemplateColumns: "84px 1fr" }}>
            <div className="form-field">
              <label htmlFor="ag-emoji">Icon</label>
              <input
                id="ag-emoji"
                type="text"
                value={agEmoji}
                onChange={(e) => setAgEmoji(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="ag-name">Tên hiển thị Agent</label>
              <input
                id="ag-name"
                type="text"
                autoFocus
                required
                value={agName}
                onChange={(e) => {
                  setAgName(e.target.value);
                  if (editingAgentMode === "create") {
                    setAgSlug(slugifyVi(e.target.value));
                  }
                }}
                placeholder="VD: Trợ Lý Kho Shopee 3D"
              />
            </div>
          </div>

          <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="form-field">
              <label htmlFor="ag-slug">Mã định danh (slug)</label>
              <input
                id="ag-slug"
                type="text"
                required
                disabled={editingAgentMode === "edit"}
                value={agSlug}
                onChange={(e) => setAgSlug(slugifyVi(e.target.value))}
                placeholder="tro-ly-kho-shopee-3d"
              />
            </div>
            <div className="form-field">
              <label htmlFor="ag-title">Chức danh chuyên môn</label>
              <input
                id="ag-title"
                type="text"
                required
                value={agTitle}
                onChange={(e) => setAgTitle(e.target.value)}
                placeholder="VD: Kiểm soát Đơn & Đánh giá Sàn"
              />
            </div>
          </div>

          <div className="grid-3" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <div className="form-field">
              <label htmlFor="ag-dept">Phòng ban</label>
              <select
                id="ag-dept"
                value={agDept}
                onChange={(e) => setAgDept(e.target.value as DepartmentId)}
              >
                <option value="marketing">Marketing Đa Kênh</option>
                <option value="operations">Vận Hành F&B & 3D</option>
                <option value="executive">Ban Điều Hành</option>
                <option value="custom">Phòng Chuyên Biệt</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="ag-line">Mảng phụ trách</label>
              <select
                id="ag-line"
                value={agLine}
                onChange={(e) => setAgLine(e.target.value as BusinessLine)}
              >
                <option value="shared">Liên mảng</option>
                <option value="fnb">F&B Trà Thái</option>
                <option value="printing_3d">Kỹ thuật 3D</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="ag-model">Model Gemini 4</label>
              <select
                id="ag-model"
                value={agModel}
                onChange={(e) => setAgModel(e.target.value)}
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                <option value="gemini-4-argon">gemini-4-argon</option>
                <option value="gemini-4-neon">gemini-4-neon</option>
                <option value="gemini-4-carbon">gemini-4-carbon</option>
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
              </select>
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="ag-desc">Mô tả tóm tắt vai trò</label>
            <input
              id="ag-desc"
              type="text"
              required
              value={agDesc}
              onChange={(e) => setAgDesc(e.target.value)}
              placeholder="Mô tả ngắn gọn công việc hàng ngày của Agent này..."
            />
          </div>

          <div className="form-field">
            <label htmlFor="ag-prompt">
              Hướng dẫn nghiệp vụ chi tiết (System Prompt)
            </label>
            <textarea
              id="ag-prompt"
              rows={5}
              required
              value={agPrompt}
              onChange={(e) => setAgPrompt(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label>Bộ công cụ được cấp quyền cho Agent</label>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "0.4rem",
                background: "var(--bg-subtle)",
                padding: "0.75rem",
                borderRadius: "8px",
                border: "1px solid var(--border)",
              }}
            >
              {AVAILABLE_AGENT_TOOLS.map((t) => (
                <label
                  key={t.name}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.45rem",
                    fontSize: "0.81rem",
                    fontWeight: 500,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={agTools.includes(t.name)}
                    onChange={() => toggleAgentTool(t.name)}
                  />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: "0.6rem",
            }}
          >
            <button
              type="button"
              className="btn"
              onClick={() => agentBuilderDialogRef.current?.close()}
            >
              Hủy
            </button>
            <button type="submit" className="btn btn-primary">
              💾 Lưu & Đưa Lên Hub Ngay
            </button>
          </div>
        </form>
      </dialog>

      {/* MODAL 4: KẾT NỐI NGUỒN DỮ LIỆU THẬT */}
      <dialog
        ref={dataSourceDialogRef}
        aria-labelledby={dataSourceDialogTitleId}
      >
        <h1
          id={dataSourceDialogTitleId}
          style={{ margin: 0, fontSize: "1.2rem" }}
        >
          🔌 Kết Nối Nguồn Dữ Liệu Thật Mới
        </h1>
        <form onSubmit={(e) => void handleCreateDataSource(e)}>
          <div className="form-field">
            <label htmlFor="ds-type">Loại nguồn dữ liệu</label>
            <select
              id="ds-type"
              value={dsType}
              onChange={(e) => setDsType(e.target.value as DataSourceType)}
            >
              <option value="google_sheets_csv">
                📊 Google Sheets (Dán link trang tính bất kỳ có quyền xem)
              </option>
              <option value="webpage_url">
                🌐 Trang Web / URL Đối thủ / Bảng giá công khai
              </option>
              <option value="rest_json_api">
                🔌 REST JSON API (Pancake, KiotViet, Facebook Ads API...)
              </option>
              <option value="incoming_webhook">
                ⚡ Incoming Webhook (Tạo link nhận đơn tự động đẩy về Hub)
              </option>
            </select>
          </div>

          <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="form-field">
              <label htmlFor="ds-name">Tên nguồn hiển thị</label>
              <input
                id="ds-name"
                type="text"
                autoFocus
                required
                value={dsName}
                onChange={(e) => {
                  setDsName(e.target.value);
                  setDsSlug(slugifyVi(e.target.value));
                }}
                placeholder="VD: Sheet Theo Dõi Đơn & Ads Tháng 12"
              />
            </div>
            <div className="form-field">
              <label htmlFor="ds-slug">Mã slug cho Agent gọi</label>
              <input
                id="ds-slug"
                type="text"
                required
                value={dsSlug}
                onChange={(e) => setDsSlug(slugifyVi(e.target.value))}
                placeholder="sheet-don-thang-12"
              />
            </div>
          </div>

          {dsType !== "incoming_webhook" ? (
            <div className="form-field">
              <label htmlFor="ds-url">
                {dsType === "google_sheets_csv"
                  ? "Đường link Google Sheets (Mở quyền 'Bất kỳ ai có liên kết đều có thể xem')"
                  : "Đường dẫn URL (https://...)"}
              </label>
              <input
                id="ds-url"
                type="url"
                required
                value={dsUrl}
                onChange={(e) => setDsUrl(e.target.value)}
                placeholder={
                  dsType === "google_sheets_csv"
                    ? "https://docs.google.com/spreadsheets/d/.../edit#gid=0"
                    : "https://..."
                }
              />
            </div>
          ) : (
            <div
              style={{
                background: "var(--bg-subtle)",
                padding: "0.75rem",
                borderRadius: "8px",
                fontSize: "0.84rem",
                marginBlockEnd: "0.85rem",
              }}
            >
              Sau khi tạo, bạn sẽ nhận ngay đường dẫn:{" "}
              <code>
                {hubBaseUrl}/api/webhooks/{dsSlug || "ten-slug"}
              </code>{" "}
              để dán vào Google Apps Script, Make, n8n, Zapier hoặc phần mềm bán hàng.
            </div>
          )}

          {dsType === "rest_json_api" && (
            <div className="grid-2" style={{ gridTemplateColumns: "120px 1fr" }}>
              <div className="form-field">
                <label htmlFor="ds-method">HTTP Method</label>
                <select
                  id="ds-method"
                  value={dsMethod}
                  onChange={(e) =>
                    setDsMethod(e.target.value as "GET" | "POST")
                  }
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="ds-headers">Headers JSON (Token / API Key)</label>
                <input
                  id="ds-headers"
                  type="text"
                  value={dsHeaders}
                  onChange={(e) => setDsHeaders(e.target.value)}
                  placeholder='{"Authorization": "Bearer YOUR_TOKEN"}'
                />
              </div>
            </div>
          )}

          <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="form-field">
              <label htmlFor="ds-sync-target">Ánh xạ tự động vào KPI?</label>
              <select
                id="ds-sync-target"
                value={dsSyncTarget}
                onChange={(e) =>
                  setDsSyncTarget(e.target.value as DataSourceSyncTarget)
                }
              >
                <option value="none">
                  Lưu làm kho dữ liệu cho Agent đọc
                </option>
                <option value="kpis">
                  Đồng bộ thẳng vào bảng KPI Morning Page
                </option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="ds-trigger-agent">
                Agent phụ trách chính (Tự kích hoạt khi có Webhook)
              </label>
              <select
                id="ds-trigger-agent"
                value={dsTriggerAgent}
                onChange={(e) => setDsTriggerAgent(e.target.value)}
              >
                <option value="">-- Không tự kích hoạt --</option>
                {agents.map((a) => (
                  <option key={a.slug} value={a.slug}>
                    {a.avatarEmoji} {a.name} ({a.slug})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {dsSyncTarget === "kpis" && (
            <div
              style={{
                fontSize: "0.8rem",
                color: "var(--text-secondary)",
                background: "#f0fdf4",
                padding: "0.65rem",
                borderRadius: "8px",
                marginBlockEnd: "0.8rem",
              }}
            >
              💡 <strong>Mẹo cột Google Sheet đồng bộ KPI:</strong> Đặt tên các cột đầu tiên là{" "}
              <code>business_line</code> (điền <code>fnb</code> hoặc <code>3d</code>),{" "}
              <code>orders_achieved</code>, <code>orders_target</code>,{" "}
              <code>ad_spend_vnd</code>, <code>ad_budget_vnd</code>,{" "}
              <code>pace_status</code>.
            </div>
          )}

          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: "0.6rem",
            }}
          >
            <button
              type="button"
              className="btn"
              onClick={() => dataSourceDialogRef.current?.close()}
            >
              Hủy
            </button>
            <button type="submit" className="btn btn-primary">
              🔌 Lưu & Đồng Bộ Ngay
            </button>
          </div>
        </form>
      </dialog>

      {/* MODAL 5: CẬP NHẬT NHANH SỐ LIỆU KPI THẬT */}
      <dialog ref={kpiDialogRef} aria-labelledby={kpiDialogTitleId}>
        <h1 id={kpiDialogTitleId} style={{ margin: 0, fontSize: "1.2rem" }}>
          ✏️ Cập Nhật Số Liệu KPI Thực Tế: {editingKpi?.label}
        </h1>
        <form onSubmit={(e) => void handleSaveKpi(e)}>
          <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="form-field">
              <label htmlFor="kpi-orders">Số đơn thực đạt</label>
              <input
                id="kpi-orders"
                type="number"
                autoFocus
                value={kpiOrders}
                onChange={(e) => setKpiOrders(Number(e.target.value))}
              />
            </div>
            <div className="form-field">
              <label htmlFor="kpi-target">Mục tiêu đơn tháng</label>
              <input
                id="kpi-target"
                type="number"
                value={kpiTarget}
                onChange={(e) => setKpiTarget(Number(e.target.value))}
              />
            </div>
          </div>
          <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="form-field">
              <label htmlFor="kpi-spend">Chi tiêu Ads thực tế (VNĐ)</label>
              <input
                id="kpi-spend"
                type="number"
                value={kpiSpend}
                onChange={(e) => setKpiSpend(Number(e.target.value))}
              />
            </div>
            <div className="form-field">
              <label htmlFor="kpi-budget">Ngân sách tháng (VNĐ)</label>
              <input
                id="kpi-budget"
                type="number"
                value={kpiBudget}
                onChange={(e) => setKpiBudget(Number(e.target.value))}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="kpi-pace">Đánh giá nhịp tiến độ</label>
            <input
              id="kpi-pace"
              type="text"
              value={kpiPace}
              onChange={(e) => setKpiPace(e.target.value)}
            />
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: "0.6rem",
            }}
          >
            <button
              type="button"
              className="btn"
              onClick={() => kpiDialogRef.current?.close()}
            >
              Hủy
            </button>
            <button type="submit" className="btn btn-primary">
              Lưu Số Liệu Thật
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
