import { GoogleGenAI } from "@google/genai";
import { ALL_NKI_TOOLS } from "../tools/index.js";
import type {
  NkiToolDefinition,
  RunAgentTurnInput,
  RunAgentTurnOutput,
  ToolExecutionContext,
} from "./types.js";

const MAX_TOOL_ROUNDS = 6;

export async function runAgentTurn(
  input: RunAgentTurnInput,
): Promise<RunAgentTurnOutput> {
  const {
    agent,
    task,
    messages,
    resolvedApprovals,
    kpis,
    dataSources,
    onDelta,
    onToolEvent,
    onRequestApproval,
    onDelegateSubtask,
  } = input;

  const toolCtx: ToolExecutionContext = {
    task,
    agent,
    kpis,
    dataSources,
    resolvedApprovals,
    requestApproval: onRequestApproval,
    delegateSubtask: onDelegateSubtask,
  };

  const enabledTools: NkiToolDefinition[] = agent.tools
    .map((name) => ALL_NKI_TOOLS[name])
    .filter((t): t is NkiToolDefinition => Boolean(t));

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return runOfflinePlaybookTurn(input, toolCtx, enabledTools);
  }

  const ai = new GoogleGenAI({ apiKey });
  const model =
    agent.model || process.env.GEMINI_DEFAULT_MODEL || "gemini-4-hydrogen";

  const conversationTranscript = messages
    .filter((m) => m.role !== "tool")
    .map((m) => `[${m.senderName} - ${m.role}]: ${m.content}`)
    .join("\n\n");

  const approvalSummary =
    resolvedApprovals.length > 0
      ? `\n\n[Lịch sử Phê duyệt của Ban Giám đốc cho Task này]:\n` +
        resolvedApprovals
          .map(
            (a) =>
              `- (${a.status.toUpperCase()}) ${a.title} | Ghi chú Sếp: ${a.reviewerNote || "Không có"}`,
          )
          .join("\n")
      : "";

  const dataSourcesHint =
    dataSources.length > 0
      ? `\n\n[Các Nguồn Dữ Liệu Thật đang kết nối trên Hub]:\n` +
        dataSources
          .map(
            (ds) =>
              `- slug="${ds.slug}" (${ds.sourceType}): ${ds.name} | Trạng thái: ${ds.lastStatus} (${ds.rowCount} bản ghi)`,
          )
          .join("\n")
      : "";

  const fullPrompt = [
    `## Công việc hiện tại trên NKI Corp Hub`,
    `- **Tiêu đề:** ${task.title}`,
    `- **Mảng kinh doanh:** ${task.businessLine}`,
    `- **Mức ưu tiên:** ${task.priority}`,
    dataSourcesHint,
    approvalSummary,
    `\n## Lịch sử trao đổi trong Task\n${conversationTranscript}`,
    `\nHãy thực hiện công việc chuyên môn của bạn bằng Tiếng Việt rõ ràng, thực chiến. Luôn ưu tiên dùng query_data_source để lấy số liệu thật đã nối trên Hub hoặc dùng fetch_live_url nếu đề bài có đường link URL.`,
  ].join("\n");

  const sdkTools = enabledTools.map((t) => ({
    type: "function" as const,
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));

  let totalTokens = 0;
  let currentInteraction = await ai.interactions.create({
    model,
    system_instruction: agent.systemPrompt,
    input: fullPrompt,
    ...(sdkTools.length > 0 ? { tools: sdkTools as never } : {}),
  });

  totalTokens += Number(
    (currentInteraction as { usage?: { total_tokens?: number } }).usage
      ?.total_tokens ?? 0,
  );

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const steps = (currentInteraction.steps ?? []) as Array<{
      type: string;
      id?: string;
      name?: string;
      arguments?: Record<string, unknown>;
    }>;

    const functionCalls = steps.filter((s) => s.type === "function_call");
    if (functionCalls.length === 0) {
      break;
    }

    const functionResults: Array<{
      type: "function_result";
      name: string;
      call_id: string;
      result: string;
    }> = [];

    for (const call of functionCalls) {
      const toolName = String(call.name ?? "");
      const callArgs = (call.arguments ?? {}) as Record<string, unknown>;
      onToolEvent("call", toolName, callArgs);

      const toolDef = ALL_NKI_TOOLS[toolName];
      let resultValue: unknown;
      if (!toolDef) {
        resultValue = { error: `Không tìm thấy công cụ ${toolName}` };
      } else {
        try {
          resultValue = await toolDef.execute(callArgs, toolCtx);
        } catch (err) {
          resultValue = {
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }

      onToolEvent("result", toolName, resultValue);
      functionResults.push({
        type: "function_result",
        name: toolName,
        call_id: String(call.id ?? toolName),
        result: JSON.stringify(resultValue),
      });
    }

    currentInteraction = await ai.interactions.create({
      model,
      previous_interaction_id: currentInteraction.id,
      system_instruction: agent.systemPrompt,
      input: functionResults as never,
      ...(sdkTools.length > 0 ? { tools: sdkTools as never } : {}),
    });

    totalTokens += Number(
      (currentInteraction as { usage?: { total_tokens?: number } }).usage
        ?.total_tokens ?? 0,
    );
  }

  const finalText =
    currentInteraction.output_text?.trim() ||
    "Đã hoàn thành bước xử lý công việc.";
  onDelta(finalText);

  return {
    text: finalText,
    tokensUsed: totalTokens,
  };
}

/**
 * Chế độ Vận hành Định lượng Nội bộ khi chưa điền GEMINI_API_KEY:
 * Vẫn thực thi thật fetch_live_url (cào URL thật), query_data_source (đọc Google Sheets / API / Webhook thật),
 * Báo giá In 3D, Tính đơn F&B, KPI và Cổng Duyệt 8 điểm dừng!
 */
async function runOfflinePlaybookTurn(
  input: RunAgentTurnInput,
  toolCtx: ToolExecutionContext,
  enabledTools: NkiToolDefinition[],
): Promise<RunAgentTurnOutput> {
  const {
    agent,
    task,
    messages,
    resolvedApprovals,
    dataSources,
    onDelta,
    onToolEvent,
  } = input;
  const lastUserMsg =
    [...messages]
      .reverse()
      .find((m) => m.role === "user" || m.role === "system")?.content ??
    task.description;
  const combinedText = `${task.title} ${lastUserMsg}`;
  const lower = combinedText.toLowerCase();
  const sections: string[] = [];

  const hasTool = (name: string) => enabledTools.some((t) => t.name === name);

  const latestApproval = resolvedApprovals[resolvedApprovals.length - 1];
  if (
    latestApproval &&
    messages[messages.length - 1]?.senderName.includes("Phê duyệt")
  ) {
    const text =
      latestApproval.status === "approved"
        ? `### Đã nhận lệnh PHÊ DUYỆT từ Ban Giám đốc\n- **Hạng mục:** ${latestApproval.title}\n- **Chỉ đạo kèm theo:** ${latestApproval.reviewerNote || "Triển khai theo đề xuất"}\n- **Trạng thái thực thi:** \`${agent.name}\` đã ghi nhận phê duyệt chính thức và tiến hành triển khai ngay theo đúng quy chuẩn NKI Corp.`
        : `### Đã nhận lệnh TẠM DỪNG / CHỈNH SỬA từ Ban Giám đốc\n- **Hạng mục:** ${latestApproval.title}\n- **Lý do / Chỉ đạo:** ${latestApproval.reviewerNote || "Điều chỉnh lại phương án"}\n- **Hành động của \`${agent.name}\`:** Đã hủy thao tác xuất bản tự động và lưu ghi chú điều chỉnh cho vòng tiếp theo.`;
    onDelta(text);
    return { text, tokensUsed: 0 };
  }

  // 0A. Nếu trong yêu cầu có đường link http/https thật -> gọi thật fetch_live_url!
  const urlMatches = combinedText.match(/https?:\/\/[^\s"'`)>]+/gi);
  if (urlMatches && urlMatches.length > 0 && hasTool("fetch_live_url")) {
    for (const rawUrl of urlMatches.slice(0, 2)) {
      onToolEvent("call", "fetch_live_url", { url: rawUrl });
      const fetched = (await ALL_NKI_TOOLS.fetch_live_url.execute(
        { url: rawUrl },
        toolCtx,
      )) as Record<string, unknown>;
      onToolEvent("result", "fetch_live_url", fetched);

      if (fetched.error) {
        sections.push(
          `### Kết Quả Đọc Trang Trực Tiếp (\`${rawUrl}\`)\n- ⚠️ Lỗi truy cập: ${String(fetched.error)}`,
        );
      } else if (fetched.contentType === "csv") {
        sections.push(
          `### Dữ Liệu Bảng Tính Trực Tuyến (\`${rawUrl}\`)\n\`\`\`csv\n${String(fetched.csvPreview).slice(0, 1200)}\n\`\`\``,
        );
      } else if (fetched.contentType === "json") {
        sections.push(
          `### Dữ Liệu API JSON Trực Tuyến (\`${rawUrl}\`)\n\`\`\`json\n${JSON.stringify(fetched.data, null, 2).slice(0, 1200)}\n\`\`\``,
        );
      } else {
        sections.push(
          `### Nội Dung Thu Thập Từ Trang Web Thật: ${String(fetched.title)}`,
          `- **Nguồn:** ${String(fetched.url)}`,
          `- **Trích xuất nội dung chính:**\n> ${String(fetched.textExcerpt).slice(0, 900)}...`,
        );
      }
    }
  }

  // 0B. Nếu trên Hub đã có Nguồn Dữ Liệu Thật -> tự động đọc qua query_data_source!
  if (
    dataSources.length > 0 &&
    hasTool("query_data_source") &&
    (lower.includes("nguồn") ||
      lower.includes("sheet") ||
      lower.includes("dữ liệu") ||
      lower.includes("đối thủ") ||
      lower.includes("báo cáo") ||
      agent.sourceOrigin === "ui")
  ) {
    const matchedSource =
      dataSources.find(
        (ds) =>
          lower.includes(ds.slug.toLowerCase()) ||
          lower.includes(ds.name.toLowerCase()),
      ) ?? dataSources[0];

    const qArgs = { sourceSlug: matchedSource.slug };
    onToolEvent("call", "query_data_source", qArgs);
    const dsResult = (await ALL_NKI_TOOLS.query_data_source.execute(
      qArgs,
      toolCtx,
    )) as Record<string, unknown>;
    onToolEvent("result", "query_data_source", dsResult);

    sections.push(
      `### Dữ Liệu Thực Tế Từ Nguồn Kết Nối: ${matchedSource.name} (\`${matchedSource.slug}\`)`,
      `- **Loại nguồn:** \`${matchedSource.sourceType}\` | **Đồng bộ lúc:** ${matchedSource.lastSyncedAt ? new Date(matchedSource.lastSyncedAt).toLocaleString("vi-VN") : "Chưa đồng bộ"}`,
      `- **Tóm tắt:** ${matchedSource.cachedPreview ?? "Không có bản xem trước"}`,
      dsResult.data
        ? `\`\`\`json\n${JSON.stringify(dsResult.data, null, 2).slice(0, 1000)}\n\`\`\``
        : "",
    );
  }

  // 1. Luồng Kỹ sư Báo giá In 3D & Linh kiện
  if (
    agent.slug === "quote-3d-engineer" ||
    (hasTool("calculate_3d_print_quote") &&
      (lower.includes("in 3d") ||
        lower.includes("stl") ||
        lower.includes("petg") ||
        lower.includes("pla") ||
        lower.includes("resin") ||
        lower.includes("báo giá")))
  ) {
    const qtyMatch = lower.match(/(\d+)\s*(cái|chiếc|bộ|sp|sản phẩm|mẫu)/);
    const gramMatch = lower.match(/(\d+)\s*(g|gram)/);
    const materialCode = lower.includes("resin")
      ? "RESIN_8K"
      : lower.includes("petg")
        ? "PETG"
        : lower.includes("abs")
          ? "ABS"
          : lower.includes("asa")
            ? "ASA"
            : lower.includes("tpu")
              ? "TPU_95A"
              : "PLA_PLUS";
    const quantity = qtyMatch ? Number(qtyMatch[1]) : 2;
    const weightGrams = gramMatch ? Number(gramMatch[1]) : 85;
    const printHours = Math.max(1, Number((weightGrams / 35).toFixed(1)));

    const quoteArgs = {
      materialCode,
      weightGrams,
      printHours,
      quantity,
      postProcessing: lower.includes("gấp") ? "urgent" : "basic",
    };
    onToolEvent("call", "calculate_3d_print_quote", quoteArgs);
    const quote = (await ALL_NKI_TOOLS.calculate_3d_print_quote.execute(
      quoteArgs,
      toolCtx,
    )) as Record<string, unknown>;
    onToolEvent("result", "calculate_3d_print_quote", quote);

    sections.push(
      `### Bảng Báo Giá Gia Công In 3D — NKI 3D Studio`,
      `- **Vật liệu đề xuất:** ${quote.material} (${quote.technology} — chịu nhiệt ~${quote.heatResistanceC}°C)`,
      `- **Thông số ước tính:** ${quote.weightGramsPerUnit}g / mẫu · ${quote.printHoursPerUnit} giờ máy / mẫu`,
      `- **Số lượng:** ${quote.quantity} sản phẩm (Chiết khấu lô: ${quote.discountAppliedPercent}%)`,
      `- **Đơn giá sau chiết khấu:** **${Number(quote.unitPriceVnd).toLocaleString("vi-VN")}đ / sp**`,
      `- **Tổng cộng dự kiến:** **${Number(quote.totalPriceVnd).toLocaleString("vi-VN")}đ**`,
      `- **Cam kết chất lượng NKI:** ${quote.packagingStandard}`,
    );

    if (quote.requiresVipApproval && hasTool("request_boss_approval")) {
      const approvalArgs = {
        gateCode: "vip_custom_quote",
        severity: "critical",
        title: `Duyệt báo giá lô In 3D lớn (${quantity} sp - ${Number(quote.totalPriceVnd).toLocaleString("vi-VN")}đ)`,
        summary: `Khách yêu cầu gia công ${quantity} sản phẩm vật liệu ${quote.material} (${weightGrams}g/mẫu). Đã áp khung chiết khấu ${quote.discountAppliedPercent}%.`,
        proposedAction: `Chốt giá ${Number(quote.totalPriceVnd).toLocaleString("vi-VN")}đ và xếp lịch dàn máy in ưu tiên.`,
      };
      onToolEvent("call", "request_boss_approval", approvalArgs);
      const apRes = await ALL_NKI_TOOLS.request_boss_approval.execute(
        approvalArgs,
        toolCtx,
      );
      onToolEvent("result", "request_boss_approval", apRes);
      sections.push(
        `\n> ⚠️ **Cổng kiểm duyệt số 5 (VIP / Lô >= 20 sp):** Đã tự động gửi phiếu trình Ban Giám đốc phê duyệt trước khi gửi chốt giá cuối cho khách.`,
      );
    }
  }

  // 2. Tra cứu linh kiện 3D
  if (
    hasTool("lookup_3d_spare_parts") &&
    (lower.includes("nozzle") ||
      lower.includes("pei") ||
      lower.includes("hotend") ||
      lower.includes("bambu") ||
      lower.includes("linh kiện"))
  ) {
    const query = lower.includes("nozzle")
      ? "nozzle"
      : lower.includes("pei")
        ? "pei"
        : lower.includes("bambu")
          ? "bambu"
          : "";
    onToolEvent("call", "lookup_3d_spare_parts", { query });
    const parts = (await ALL_NKI_TOOLS.lookup_3d_spare_parts.execute(
      { query },
      toolCtx,
    )) as {
      items: Array<{ sku: string; name: string; priceVnd: number; stockQty: number }>;
    };
    onToolEvent("result", "lookup_3d_spare_parts", parts);
    sections.push(
      `### Tồn Kho Phụ Linh Kiện 3D Khớp Yêu Cầu`,
      ...parts.items.map(
        (p) =>
          `- \`${p.sku}\` **${p.name}** — Giá: **${p.priceVnd.toLocaleString("vi-VN")}đ** (Tồn kho: **${p.stockQty}** cái)`,
      ),
    );
  }

  // 3. Luồng Đơn hàng & Combo F&B Trà sữa Thái / Ăn vặt
  if (
    agent.slug === "fnb-order-care" ||
    (hasTool("calculate_fnb_order_combo") &&
      (lower.includes("trà") ||
        lower.includes("ăn vặt") ||
        lower.includes("combo") ||
        lower.includes("chân gà") ||
        lower.includes("bánh tráng")))
  ) {
    const fnbArgs = {
      items: [
        { code: "CB-VP4", qty: 1 },
        { code: "AV-CGST", qty: 1 },
      ],
      distanceKm: 3.5,
    };
    onToolEvent("call", "calculate_fnb_order_combo", fnbArgs);
    const order = (await ALL_NKI_TOOLS.calculate_fnb_order_combo.execute(
      fnbArgs,
      toolCtx,
    )) as {
      lineItems: Array<{ name: string; qty: number; subtotalVnd: number }>;
      shippingFeeVnd: number;
      grandTotalVnd: number;
      packagingChecklist: string[];
    };
    onToolEvent("result", "calculate_fnb_order_combo", order);

    sections.push(
      `### Tư Vấn Đơn & Quy Chuẩn Đóng Gói F&B NKI`,
      ...order.lineItems.map(
        (i) =>
          `- **${i.qty}x ${i.name}:** ${i.subtotalVnd.toLocaleString("vi-VN")}đ`,
      ),
      `- **Phí giao dự kiến (3.5km):** ${order.shippingFeeVnd.toLocaleString("vi-VN")}đ`,
      `- **Tổng thanh toán:** **${order.grandTotalVnd.toLocaleString("vi-VN")}đ**`,
      `- **Checklist Bếp & Đóng gói:**\n  - ${order.packagingChecklist.join("\n  - ")}`,
    );
  }

  // 4. Luồng Morning Report 8:00 AM
  if (agent.slug === "morning-report") {
    onToolEvent("call", "read_business_kpis", {});
    const kpiRes = (await ALL_NKI_TOOLS.read_business_kpis.execute(
      {},
      toolCtx,
    )) as { kpis: ToolExecutionContext["kpis"] };
    onToolEvent("result", "read_business_kpis", kpiRes);

    sections.push(
      `### NKI Morning Page — Báo Cáo Điều Hành Sáng 8:00 AM`,
      `| Mảng kinh doanh | Đơn đạt được | Chi tiêu Ads | CPA thực tế | Nhịp độ |`,
      `| :--- | :---: | :---: | :---: | :--- |`,
      ...kpiRes.kpis.map(
        (k) =>
          `| **${k.label}** | ${k.ordersAchieved}/${k.ordersTarget} đơn | ${k.adSpendVnd.toLocaleString("vi-VN")}đ / ${k.adBudgetVnd.toLocaleString("vi-VN")}đ | **${k.cpaVnd.toLocaleString("vi-VN")}đ** | ${k.paceStatus} |`,
      ),
      `\n**Đề xuất Profit Loop trong ngày:**`,
      `1. **Dừng lỗ (Kill Loser):** Tắt nhóm bài quảng cáo menu tổng hợp có CPA > 80.000đ.`,
      `2. **Nhân bản bài thắng (+20% ngân sách):** Ưu tiên Reels *Trà Thái tách đá riêng* và bài *Báo giá file STL 5 phút*.`,
    );
  }

  // 5. Luồng Ad Studio
  if (agent.slug === "ad-studio" && sections.length === 0) {
    onToolEvent("call", "read_nki_knowledge", { docKey: "buyerVoiceDictionary" });
    const voiceDoc = await ALL_NKI_TOOLS.read_nki_knowledge.execute(
      { docKey: "buyerVoiceDictionary" },
      toolCtx,
    );
    onToolEvent("result", "read_nki_knowledge", { loaded: Boolean(voiceDoc) });

    sections.push(
      `### Bản Nháp Sáng Tạo Đa Góc Tiếp Cận — NKI Ad Studio`,
      `**Góc 1 (Đánh trúng nỗi đau người mua thật):**`,
      `- *Hook 3s đầu (Reels/TikTok 9:16):* "Đặt trà Thái tới văn phòng đá tan loãng toẹt? Xem NKI đóng túi đá riêng giữ đậm cốt trà tới chiều!" / "Cần in 3D gấp bảo vệ đồ án mà chờ shop báo giá cả buổi?"`,
      `- *Thân video (03s–13s):* Quay cận cảnh thao tác thực tế tại quầy/xưởng NKI + bằng chứng chất lượng thật.`,
      `- *CTA (13s–20s):* Nhắn tin ngay dưới bài nhận tư vấn & ưu đãi ship nhanh trong khu vực.`,
    );

    if (hasTool("request_boss_approval")) {
      const apArgs = {
        gateCode: "ad_ready_to_launch",
        severity: "high",
        title: `Duyệt kịch bản & bài chạy Ads mới cho "${task.title}"`,
        summary: `Ad Studio đã hoàn thiện kịch bản 20s và nội dung Click-to-Messenger dựa trên Từ điển Ngôn từ Khách hàng.`,
        proposedAction: `Phê duyệt nội dung để đưa lên trình quản lý quảng cáo FB/IG & TikTok.`,
      };
      onToolEvent("call", "request_boss_approval", apArgs);
      const apRes = await ALL_NKI_TOOLS.request_boss_approval.execute(
        apArgs,
        toolCtx,
      );
      onToolEvent("result", "request_boss_approval", apRes);
      sections.push(
        `\n> ⏸️ **Cổng kiểm duyệt số 1 (Ad Ready to Launch):** Đã chuyển bản nháp vào mục **Cần Sếp Duyệt** trên NKI Hub.`,
      );
    }
  }

  // 6. Luồng Quản lý cấp cao (CMO / COO)
  if ((agent.slug === "cmo" || agent.slug === "coo-ops") && sections.length === 0) {
    const targetSubAgent =
      agent.slug === "cmo"
        ? task.businessLine === "printing_3d"
          ? "ad-studio"
          : "competitor-radar"
        : task.businessLine === "printing_3d"
          ? "quote-3d-engineer"
          : "fnb-order-care";

    if (hasTool("delegate_subtask")) {
      const delArgs = {
        toAgentSlug: targetSubAgent,
        title: `Triển khai chi tiết: ${task.title}`,
        description: `Thực hiện phần việc chuyên môn theo chỉ đạo từ ${agent.name} cho yêu cầu: "${lastUserMsg}"`,
        businessLine: task.businessLine,
        priority: task.priority,
      };
      onToolEvent("call", "delegate_subtask", delArgs);
      const delRes = await ALL_NKI_TOOLS.delegate_subtask.execute(delArgs, toolCtx);
      onToolEvent("result", "delegate_subtask", delRes);
    }

    sections.push(
      `### Kế Hoạch Điều Phối Từ ${agent.name} (${agent.title})`,
      `1. Đã tiếp nhận yêu cầu **"${task.title}"** thuộc mảng \`${task.businessLine}\`.`,
      `2. Đã tự động khởi tạo và phân công công việc chuyên môn xuống cho \`${targetSubAgent}\` trên cùng NKI Corp Hub.`,
      `3. Mọi điểm chạm liên quan ngân sách quảng cáo, giá sỉ B2B hoặc khiếu nại sẽ được giữ lại tại cổng **Cần Sếp Duyệt**.`,
    );
  }

  if (sections.length === 0) {
    sections.push(
      `### Báo Cáo Xử Lý Từ ${agent.name} (${agent.title})`,
      `Đã tiếp nhận yêu cầu: *"${lastUserMsg}"*`,
      `- **Hướng dẫn nghiệp vụ đang áp dụng:** ${agent.systemPrompt.slice(0, 240)}...`,
      `- **Công cụ trang bị:** ${agent.tools.map((t) => `\`${t}\``).join(", ") || "Mặc định"}`,
    );
  }

  sections.push(
    `\n---\n*💡 Chế độ hiện tại: **Định lượng & Kết nối Dữ liệu Thật** (chưa điền \`GEMINI_API_KEY\` trong \`.env\`). Khi điền khóa Gemini API, \`${agent.model}\` sẽ phân tích sâu toàn bộ dữ liệu thu thập được bằng ngôn ngữ tự nhiên.*`,
  );

  const finalOutput = sections.join("\n");
  onDelta(finalOutput);
  return { text: finalOutput, tokensUsed: 0 };
}
