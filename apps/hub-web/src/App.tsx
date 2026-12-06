import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  BUSINESS_LINE_LABELS,
  DEPARTMENT_LABELS,
  type ApprovalRecord,
  type BusinessLine,
  type DepartmentId,
  type HubOverviewSnapshot,
  type HubUiWsEvent,
  type RoutineRecord,
  type TaskMessageRecord,
  type TaskPriority,
  type TaskRecord,
} from "@nki/protocol";
import { hubApi, type CatalogPayload } from "./api.js";

type NavTab = "morning" | "approvals" | "workspace" | "org" | "routines";

const STATUS_LABELS: Record<TaskRecord["status"], string> = {
  queued: "Đang xếp hàng",
  running: "Đang xử lý...",
  awaiting_approval: "Chờ Sếp duyệt",
  completed: "Hoàn thành",
  failed: "Lỗi thực thi",
};

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("morning");
  const [overview, setOverview] = useState<HubOverviewSnapshot | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [routines, setRoutines] = useState<RoutineRecord[]>([]);
  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedMessages, setSelectedMessages] = useState<TaskMessageRecord[]>([]);
  const [streamingText, setStreamingText] = useState<Record<string, string>>({});
  const [replyInput, setReplyInput] = useState("");

  // Native <dialog> refs (Modern Web Guidance compliant)
  const newTaskDialogRef = useRef<HTMLDialogElement | null>(null);
  const approvalDialogRef = useRef<HTMLDialogElement | null>(null);
  const newTaskTitleId = useId();
  const approvalDialogTitleId = useId();
  const kpiTableCaptionId = useId();
  const partsTableCaptionId = useId();

  // Form state cho Giao việc mới
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDesc, setNewTaskDesc] = useState("");
  const [newTaskAgent, setNewTaskAgent] = useState("cmo");
  const [newTaskLine, setNewTaskLine] = useState<BusinessLine>("shared");
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>("normal");

  // Form state cho Duyệt 8 điểm dừng
  const [activeApproval, setActiveApproval] = useState<ApprovalRecord | null>(null);
  const [reviewerNote, setReviewerNote] = useState("");

  const refreshAll = useCallback(async () => {
    try {
      const [ov, tList, apList, rList, cat] = await Promise.all([
        hubApi.getOverview(),
        hubApi.getTasks(),
        hubApi.getApprovals(),
        hubApi.getRoutines(),
        hubApi.getCatalog(),
      ]);
      setOverview(ov);
      setTasks(tList);
      setApprovals(apList);
      setRoutines(rList);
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
          // ignore malformed ws frame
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
    const d1 = newTaskDialogRef.current;
    const d2 = approvalDialogRef.current;
    const resetReturnVal = (e: Event) => {
      (e.currentTarget as HTMLDialogElement).returnValue = "";
    };
    d1?.addEventListener("close", resetReturnVal);
    d2?.addEventListener("close", resetReturnVal);
    return () => {
      d1?.removeEventListener("close", resetReturnVal);
      d2?.removeEventListener("close", resetReturnVal);
    };
  }, []);

  const openNewTaskModal = (defaultAgentSlug?: string) => {
    if (defaultAgentSlug) setNewTaskAgent(defaultAgentSlug);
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

  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const agents = overview?.agents ?? [];
  const onlineCount = agents.filter((a) => a.status !== "offline").length;
  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? null;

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
            <span>🏛️ Sơ Đồ Nhân Sự AI</span>
            <span style={{ fontSize: "0.75rem", opacity: 0.8 }}>
              {onlineCount}/{agents.length}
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
              : "🟡 Chế độ Định lượng Nội bộ (Chưa điền GEMINI_API_KEY)"}
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <h1 style={{ margin: 0, fontSize: "1.45rem" }}>
              {activeTab === "morning" && "NKI Morning Page — Bức Tranh Điều Hành"}
              {activeTab === "approvals" &&
                "Hộp Thư Kiểm Duyệt — 8 Điểm Dừng Bắt Buộc"}
              {activeTab === "workspace" &&
                "Không Gian Giao Việc & Theo Dõi Agent Trực Tiếp"}
              {activeTab === "org" && "Sơ Đồ Tổ Chức Đội Ngũ NKI Agents"}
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
              onClick={() => void refreshAll()}
            >
              🔄 Làm mới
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
            }}
          >
            {errorBanner}
          </div>
        )}

        {/* TAB 1: MORNING PAGE */}
        {activeTab === "morning" && (
          <>
            <div className="grid-3">
              <div className="card">
                <div style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
                  Nhân sự AI Trực tuyến
                </div>
                <div style={{ fontSize: "1.8rem", fontWeight: 800 }}>
                  {onlineCount} / {agents.length}
                </div>
                <div style={{ fontSize: "0.82rem", color: "var(--emerald)" }}>
                  Tự động điểm danh qua NKI Hub WebSocket
                </div>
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
                      title: "Tổng hợp NKI Morning Page tức thời",
                      description:
                        "Đọc KPI hiện tại của mảng F&B và Kỹ thuật 3D, xuất báo cáo Morning Page 1 trang kèm đề xuất tối ưu ngân sách hôm nay.",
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
                    "--label-5": '"Nhịp tiến độ"',
                  } as React.CSSProperties
                }
              >
                <caption id={kpiTableCaptionId}>
                  1. Bức Tranh Mục Tiêu Tháng (Goal Snapshot — F&B & Kỹ Thuật 3D)
                </caption>
                <thead>
                  <tr>
                    <th>Mảng Kinh Doanh</th>
                    <th>Đơn Đạt Được / Mục Tiêu</th>
                    <th>Chi Tiêu Ads Lũy Kế</th>
                    <th>Chi Phí / Đơn (CPA)</th>
                    <th>Nhịp Độ</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.kpis ?? []).map((kpi) => {
                    const pct = Math.min(
                      100,
                      Math.round((kpi.ordersAchieved / kpi.ordersTarget) * 100),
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
                          <span className="pill pill-online">{kpi.paceStatus}</span>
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
                ⚡ Kịch bản Tự động hóa Thực chiến 1-Chạm (Click để chạy thử ngay):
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
                    void handleQuickScenario({
                      title: "Điều phối Chiến dịch Đẩy Doanh Số Tuần Mới",
                      description:
                        "Hãy lập kế hoạch đẩy đơn tuần này cho mảng In 3D gia công và giao ngay việc con cho Ad Studio thiết kế mẫu quảng cáo.",
                      assignedAgentSlug: "cmo",
                      businessLine: "printing_3d",
                    })
                  }
                >
                  🎯 Giao CMO Điều Phối & Tự Phân Việc Cho Cấp Dưới
                </button>
              </div>
            </div>

            <div className="workspace-split">
              <div className="card" style={{ overflowY: "auto", maxBlockSize: "680px" }}>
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
                        placeholder="Nhập chỉ đạo tiếp theo hoặc câu hỏi thêm cho Agent này..."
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

        {/* TAB 4: ORG ROSTER */}
        {activeTab === "org" && (
          <>
            {(["marketing", "operations", "custom"] as DepartmentId[]).map(
              (dept) => {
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
                            }}
                          >
                            <div style={{ fontSize: "1.6rem" }}>{ag.avatarEmoji}</div>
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
                                  ? "🟡 Đang chạy việc"
                                  : "⚪ Ngoại tuyến"}
                            </span>
                          </div>
                          <h3 style={{ margin: "0.5rem 0 0.15rem" }}>{ag.name}</h3>
                          <div
                            style={{
                              fontSize: "0.83rem",
                              color: "var(--text-muted)",
                              marginBlockEnd: "0.5rem",
                            }}
                          >
                            {ag.title} · Báo cáo cho: <code>{ag.reportsTo}</code>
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
                              marginBlockStart: "0.75rem",
                            }}
                          >
                            <span
                              style={{
                                fontSize: "0.78rem",
                                color: "var(--text-muted)",
                              }}
                            >
                              Đã chạy: {ag.totalRuns} lượt
                            </span>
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
              },
            )}
          </>
        )}

        {/* TAB 5: ROUTINES & CATALOG */}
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
                  <div style={{ display: "flex", gap: "0.5rem", marginBlockStart: "0.75rem" }}>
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
                  Kho Phụ Linh Kiện & Nhựa In 3D NKI (Dữ liệu thật dùng cho Agent Tra cứu)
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

      {/* MODAL 1: GIAO VIỆC MỚI (Native <dialog> theo chuẩn Modern Web Guidance) */}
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
              placeholder="VD: Báo giá in 15 gá kẹp cảm biến nhựa ASA ngoài trời"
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
                onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
              >
                <option value="normal">Bình thường</option>
                <option value="high">Cao</option>
                <option value="urgent">Khẩn cấp</option>
              </select>
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="task-desc-input">Đề bài & Thông tin chi tiết</label>
            <textarea
              id="task-desc-input"
              rows={4}
              required
              value={newTaskDesc}
              onChange={(e) => setNewTaskDesc(e.target.value)}
              placeholder="Mô tả mục tiêu, số lượng, thông số file 3D hoặc yêu cầu chiến dịch..."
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

      {/* MODAL 2: PHÊ DUYỆT 8 ĐIỂM DỪNG (Native <dialog> theo chuẩn Modern Web Guidance) */}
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
    </div>
  );
}
