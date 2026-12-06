import { describe, expect, it } from "vitest";
import { ALL_NKI_TOOLS } from "../tools/index.js";
import type { ToolExecutionContext } from "../engine/types.js";

function createDummyCtx(): {
  ctx: ToolExecutionContext;
  approvals: Array<Record<string, unknown>>;
} {
  const approvals: Array<Record<string, unknown>> = [];
  const ctx: ToolExecutionContext = {
    task: {
      id: "task-1",
      title: "Test task",
      description: "Test",
      businessLine: "printing_3d",
      assignedAgentSlug: "quote-3d-engineer",
      createdBy: "boss",
      parentTaskId: null,
      routineId: null,
      status: "running",
      priority: "normal",
      resultSummary: null,
      tokensUsed: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    agent: {
      slug: "quote-3d-engineer",
      name: "Kỹ Sư 3D",
      title: "Test",
      department: "operations",
      businessLine: "printing_3d",
      reportsTo: "coo-ops",
      avatarEmoji: "🖨️",
      model: "gemini-4-hydrogen",
      description: "Test",
      tools: [],
      defaultRoutines: [],
      systemPrompt: "Test",
    },
    kpis: [],
    resolvedApprovals: [],
    requestApproval: (req) => approvals.push(req),
    delegateSubtask: () => {},
  };
  return { ctx, approvals };
}

describe("NKI Domain Tools", () => {
  it("tính báo giá In 3D chuẩn và bật cờ VIP khi số lượng >= 20", async () => {
    const { ctx } = createDummyCtx();
    const res = (await ALL_NKI_TOOLS.calculate_3d_print_quote.execute(
      {
        materialCode: "PETG",
        weightGrams: 80,
        printHours: 2,
        quantity: 25,
        postProcessing: "basic",
      },
      ctx,
    )) as {
      discountAppliedPercent: number;
      requiresVipApproval: boolean;
      totalPriceVnd: number;
    };

    expect(res.discountAppliedPercent).toBe(15);
    expect(res.requiresVipApproval).toBe(true);
    expect(res.totalPriceVnd).toBeGreaterThan(1000000);
  });

  it("nhắc đóng túi đá riêng khi đơn Trà sữa Thái giao xa >= 2km", async () => {
    const { ctx } = createDummyCtx();
    const res = (await ALL_NKI_TOOLS.calculate_fnb_order_combo.execute(
      {
        items: [{ code: "TST-DO", qty: 4 }],
        distanceKm: 3.5,
      },
      ctx,
    )) as {
      packagingChecklist: string[];
      grandTotalVnd: number;
    };

    expect(res.grandTotalVnd).toBeGreaterThan(100000);
    expect(
      res.packagingChecklist.some((line) => line.includes("đóng túi đá riêng")),
    ).toBe(true);
  });
});
