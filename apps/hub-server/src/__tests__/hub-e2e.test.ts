import http from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentToHubWsMessage, HubToAgentWsMessage } from "@nki/protocol";
import { createHubServer } from "../app.js";

async function waitForCondition(
  fn: () => Promise<boolean> | boolean,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error("Timeout waiting for condition");
}

describe("NKI Corp Hub Control Plane E2E (V2: UI Agents & Real Data Connectors)", () => {
  let cleanupFns: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const fn of cleanupFns.reverse()) {
      await fn();
    }
    cleanupFns = [];
  });

  it("đăng ký Agent qua WebSocket, điều phối Task, dừng tại Cổng Duyệt VIP #5 và tiếp tục khi Sếp Approve", async () => {
    const secret = "test-hub-secret";
    const { server, core } = createHubServer({
      dbPath: ":memory:",
      hubSecret: secret,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    cleanupFns.push(
      () =>
        new Promise<void>((resolve) => {
          core.shutdown();
          server.close(() => resolve());
        }),
    );

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/agents`);
    cleanupFns.push(() => ws.close());

    const send = (msg: AgentToHubWsMessage) => ws.send(JSON.stringify(msg));

    ws.on("open", () => {
      send({
        type: "agent:register",
        secret,
        workerName: "test-worker",
        agents: [
          {
            slug: "quote-3d-engineer",
            name: "Kỹ Sư Báo Giá 3D",
            title: "Chuyên viên Báo giá In 3D",
            department: "operations",
            businessLine: "printing_3d",
            reportsTo: "coo-ops",
            avatarEmoji: "🖨️",
            model: "gemini-4-hydrogen",
            description: "Báo giá 3D tự động",
            systemPrompt: "Báo giá chuẩn NKI",
            tools: ["calculate_3d_print_quote", "request_boss_approval"],
            defaultRoutines: [],
          },
        ],
      });
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as HubToAgentWsMessage;
      if (msg.type === "hub:dispatch_task") {
        const { task, resolvedApprovals } = msg;
        send({
          type: "task:started",
          taskId: task.id,
          agentSlug: task.assignedAgentSlug,
        });

        if (resolvedApprovals.length === 0) {
          send({
            type: "task:request_approval",
            taskId: task.id,
            agentSlug: task.assignedAgentSlug,
            gateCode: "vip_custom_quote",
            severity: "critical",
            title: "Duyệt báo giá lô 25 vỏ hộp PETG",
            summary: "Đơn hàng >= 20 sản phẩm cần Sếp chốt chiết khấu 15%.",
            proposedAction: "Chốt đơn 1.700.000đ",
          });
          send({
            type: "task:completed",
            taskId: task.id,
            agentSlug: task.assignedAgentSlug,
            output: "Đã tính báo giá và gửi trình Sếp duyệt.",
            tokensUsed: 120,
          });
        } else {
          send({
            type: "task:completed",
            taskId: task.id,
            agentSlug: task.assignedAgentSlug,
            output: `Đã nhận lệnh PHÊ DUYỆT từ Sếp (${resolvedApprovals[0].reviewerNote}) và hoàn tất gửi báo giá cho khách!`,
            tokensUsed: 95,
          });
        }
      }
    });

    await waitForCondition(
      () => core.db.getAgent("quote-3d-engineer")?.status === "online",
    );

    const createRes = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Báo giá 25 cái vỏ hộp nhựa PETG",
        description: "Khách B2B cần in 25 cái vỏ hộp",
        businessLine: "printing_3d",
        assignedAgentSlug: "quote-3d-engineer",
        priority: "high",
      }),
    });
    expect(createRes.status).toBe(201);
    const createdTask = (await createRes.json()) as { id: string };

    await waitForCondition(
      () => core.db.getTask(createdTask.id)?.status === "awaiting_approval",
    );

    const pendingApproval = core.db
      .listApprovals("pending")
      .find((a) => a.taskId === createdTask.id);
    expect(pendingApproval).toBeDefined();

    const resolveRes = await fetch(
      `${baseUrl}/api/approvals/${pendingApproval!.id}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "approved",
          reviewerNote: "Duyệt giá 1.7M, tặng kèm miễn phí ship nội thành.",
        }),
      },
    );
    expect(resolveRes.status).toBe(200);

    await waitForCondition(
      () => core.db.getTask(createdTask.id)?.status === "completed",
    );

    const finalTask = core.db.getTask(createdTask.id)!;
    expect(finalTask.tokensUsed).toBe(215);
    expect(finalTask.resultSummary).toContain("PHÊ DUYỆT");
  });

  it("tạo Agent trực tiếp từ Web UI API, đồng bộ CSV thật vào KPI và tự kích hoạt Agent qua Incoming Webhook", async () => {
    // Dựng mock server trả về bảng CSV thật
    const csvServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8" });
      res.end(
        [
          "business_line,orders_achieved,orders_target,ad_spend_vnd,ad_budget_vnd,pace_status",
          "fnb,210,300,3780000,6000000,Vượt kế hoạch +12%",
          "3d,95,150,2375000,5000000,Tăng trưởng tốt",
        ].join("\n"),
      );
    });
    await new Promise<void>((resolve) =>
      csvServer.listen(0, "127.0.0.1", resolve),
    );
    const csvPort = (csvServer.address() as AddressInfo).port;
    cleanupFns.push(
      () => new Promise<void>((resolve) => csvServer.close(() => resolve())),
    );

    const secret = "test-v2-secret";
    const { server, core } = createHubServer({
      dbPath: ":memory:",
      hubSecret: secret,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanupFns.push(
      () =>
        new Promise<void>((resolve) => {
          core.shutdown();
          server.close(() => resolve());
        }),
    );

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/agents`);
    cleanupFns.push(() => ws.close());
    const send = (msg: AgentToHubWsMessage) => ws.send(JSON.stringify(msg));

    let syncedUiAgentSlug = "";
    ws.on("open", () => {
      send({
        type: "agent:register",
        secret,
        workerName: "worker-v2",
        agents: [],
      });
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as HubToAgentWsMessage;
      if (msg.type === "hub:sync_agent" && msg.action === "upsert") {
        syncedUiAgentSlug = msg.agentSlug;
      }
      if (msg.type === "hub:dispatch_task") {
        send({
          type: "task:started",
          taskId: msg.task.id,
          agentSlug: msg.agentConfig.slug,
        });
        send({
          type: "task:completed",
          taskId: msg.task.id,
          agentSlug: msg.agentConfig.slug,
          output: `Agent động '${msg.agentConfig.name}' đã xử lý sự kiện thành công!`,
          tokensUsed: 42,
        });
      }
    });

    await waitForCondition(() => ws.readyState === WebSocket.OPEN);
    await new Promise((r) => setTimeout(r, 80));

    // 1. Tạo Agent mới hoàn toàn qua REST API (như từ Web UI)
    const agRes = await fetch(`${baseUrl}/api/agents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "shopee-order-bot",
        name: "Trợ Lý Đơn Shopee",
        title: "Xử lý đơn tự động từ Webhook",
        department: "custom",
        businessLine: "printing_3d",
        reportsTo: "coo-ops",
        avatarEmoji: "🛒",
        model: "gemini-4-hydrogen",
        description: "Nhận đơn Shopee tự động",
        systemPrompt: "Xác nhận đơn Shopee và kiểm tra tồn kho 3D.",
        tools: ["query_data_source"],
      }),
    });
    expect(agRes.status).toBe(201);
    await waitForCondition(() => syncedUiAgentSlug === "shopee-order-bot");
    expect(core.db.getAgent("shopee-order-bot")?.status).toBe("online");

    // 2. Nối nguồn CSV (Google Sheets mode) ánh xạ thẳng vào KPI thật
    const dsRes = await fetch(`${baseUrl}/api/data-sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "kpi-thang-12",
        name: "Sheet KPI Thật Tháng 12",
        sourceType: "google_sheets_csv",
        businessLine: "shared",
        url: `http://127.0.0.1:${csvPort}/kpi.csv`,
        syncTarget: "kpis",
      }),
    });
    expect(dsRes.status).toBe(201);

    const kpisAfterCsv = core.db.listKpis();
    const fnbKpi = kpisAfterCsv.find((k) => k.businessLine === "fnb")!;
    const d3Kpi = kpisAfterCsv.find((k) => k.businessLine === "printing_3d")!;
    expect(fnbKpi.ordersAchieved).toBe(210);
    expect(d3Kpi.ordersAchieved).toBe(95);

    // 3. Tạo nguồn Incoming Webhook tự kích hoạt Agent 'shopee-order-bot'
    const whSourceRes = await fetch(`${baseUrl}/api/data-sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "don-shopee-3d",
        name: "Webhook Đơn Shopee 3D",
        sourceType: "incoming_webhook",
        businessLine: "printing_3d",
        triggerAgentSlug: "shopee-order-bot",
      }),
    });
    expect(whSourceRes.status).toBe(201);

    // 4. Bắn sự kiện đơn mới vào /api/webhooks/don-shopee-3d (+5 đơn)
    const whFireRes = await fetch(`${baseUrl}/api/webhooks/don-shopee-3d`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderCode: "SPX-9981",
        businessLine: "printing_3d",
        addOrders: 5,
      }),
    });
    expect(whFireRes.status).toBe(202);
    const whBody = (await whFireRes.json()) as { triggeredTaskId: string };
    expect(whBody.triggeredTaskId).toBeTruthy();

    await waitForCondition(
      () => core.db.getTask(whBody.triggeredTaskId)?.status === "completed",
    );

    const updated3dKpi = core.db
      .listKpis()
      .find((k) => k.businessLine === "printing_3d")!;
    expect(updated3dKpi.ordersAchieved).toBe(100); // 95 + 5 từ webhook!
  });
});
