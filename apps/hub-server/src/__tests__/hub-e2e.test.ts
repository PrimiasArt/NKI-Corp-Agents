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

describe("NKI Corp Hub Control Plane E2E", () => {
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
            tools: ["calculate_3d_print_quote", "request_boss_approval"],
            defaultRoutines: [
              {
                slug: "test-routine",
                title: "Kiểm tra máy in sáng",
                cronExpr: "0 7 * * *",
                humanSchedule: "07:00 hàng ngày",
                businessLine: "printing_3d",
                prompt: "Kiểm tra hàng đợi in",
                enabledByDefault: true,
              },
            ],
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
          agentSlug: "quote-3d-engineer",
        });

        if (resolvedApprovals.length === 0) {
          send({
            type: "task:request_approval",
            taskId: task.id,
            agentSlug: "quote-3d-engineer",
            gateCode: "vip_custom_quote",
            severity: "critical",
            title: "Duyệt báo giá lô 25 vỏ hộp PETG",
            summary: "Đơn hàng >= 20 sản phẩm cần Sếp chốt chiết khấu 15%.",
            proposedAction: "Chốt đơn 1.700.000đ",
          });
          send({
            type: "task:completed",
            taskId: task.id,
            agentSlug: "quote-3d-engineer",
            output: "Đã tính báo giá và gửi trình Sếp duyệt.",
            tokensUsed: 120,
          });
        } else {
          send({
            type: "task:completed",
            taskId: task.id,
            agentSlug: "quote-3d-engineer",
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
});
