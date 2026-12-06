import {
  CATALOG_3D_MATERIALS,
  CATALOG_3D_PARTS,
  CATALOG_FNB_MENU,
  ESCALATION_GATES,
  readKnowledgeDoc,
  type KnowledgeDocKey,
} from "@nki/knowledge";
import type { ApprovalGateCode, BusinessLine, TaskPriority } from "@nki/protocol";
import type { NkiToolDefinition } from "../engine/types.js";

function normalizeSheetUrl(rawUrl: string): string {
  const m = rawUrl
    .trim()
    .match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!m) return rawUrl.trim();
  if (rawUrl.includes("/export?") || rawUrl.includes("output=csv")) {
    return rawUrl.trim();
  }
  const gid = rawUrl.match(/[?#&]gid=(\d+)/);
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid[1]}` : ""}`;
}

export const fetchLiveUrlTool: NkiToolDefinition = {
  name: "fetch_live_url",
  description:
    "Truy cập trực tiếp một đường link URL trang web, bài viết, trang giá đối thủ, link Google Sheet chia sẻ hoặc REST JSON endpoint để đọc nội dung mới nhất theo thời gian thực.",
  parameters: {
    type: "object",
    properties: {
      url: {
        type: "string",
        description: "Đường dẫn http:// hoặc https:// cần lấy dữ liệu trực tiếp",
      },
    },
    required: ["url"],
  },
  async execute(args) {
    const rawUrl = String(args.url ?? "").trim();
    if (!/^https?:\/\//i.test(rawUrl)) {
      return { error: "URL phải bắt đầu bằng http:// hoặc https://" };
    }

    const finalUrl = normalizeSheetUrl(rawUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);

    try {
      const res = await fetch(finalUrl, {
        headers: {
          "User-Agent": "NKI-Agent-LiveFetcher/2.0",
          Accept:
            "application/json, text/csv, text/html, application/xhtml+xml, text/plain, */*",
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        return {
          url: finalUrl,
          status: res.status,
          error: `Không thể truy cập trang (${res.status} ${res.statusText})`,
        };
      }

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      const rawText = await res.text();

      if (contentType.includes("application/json")) {
        try {
          const parsed = JSON.parse(rawText) as unknown;
          return {
            url: finalUrl,
            contentType: "json",
            data: Array.isArray(parsed) ? parsed.slice(0, 50) : parsed,
          };
        } catch {
          // fall through
        }
      }

      if (
        contentType.includes("text/csv") ||
        finalUrl.includes("format=csv") ||
        finalUrl.includes("output=csv")
      ) {
        const lines = rawText
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0)
          .slice(0, 60);
        return {
          url: finalUrl,
          contentType: "csv",
          rowCountPreview: lines.length,
          csvPreview: lines.join("\n"),
        };
      }

      const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const cleanText = rawText
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      return {
        url: finalUrl,
        contentType: "webpage",
        title: titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : finalUrl,
        textExcerpt: cleanText.slice(0, 5000),
      };
    } catch (err) {
      return {
        url: finalUrl,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  },
};

export const queryDataSourceTool: NkiToolDefinition = {
  name: "query_data_source",
  description:
    "Đọc dữ liệu thực tế đã kết nối trên NKI Corp Hub (Google Sheets, Trang Web đối thủ, API Bán hàng/Quảng cáo, hoặc Webhook đơn hàng). Để trống sourceSlug để xem danh sách toàn bộ các nguồn đang có.",
  parameters: {
    type: "object",
    properties: {
      sourceSlug: {
        type: "string",
        description:
          "Mã định danh (slug) của nguồn dữ liệu đã kết nối trên Hub (tùy chọn)",
      },
      keyword: {
        type: "string",
        description: "Từ khóa lọc nhanh các dòng dữ liệu có liên quan (tùy chọn)",
      },
    },
  },
  execute(args, ctx) {
    const slug = String(args.sourceSlug ?? "")
      .trim()
      .toLowerCase();
    const keyword = String(args.keyword ?? "")
      .trim()
      .toLowerCase();

    if (ctx.dataSources.length === 0) {
      return {
        sourcesCount: 0,
        message:
          "Hiện chưa có nguồn dữ liệu ngoài nào được cấu hình trong mục 'Nguồn Dữ Liệu Thật' trên NKI Hub.",
      };
    }

    if (!slug) {
      return {
        sourcesCount: ctx.dataSources.length,
        availableSources: ctx.dataSources.map((s) => ({
          slug: s.slug,
          name: s.name,
          sourceType: s.sourceType,
          businessLine: s.businessLine,
          lastSyncedAt: s.lastSyncedAt,
          lastStatus: s.lastStatus,
          rowCount: s.rowCount,
          preview: s.cachedPreview,
        })),
      };
    }

    const found = ctx.dataSources.find((s) => s.slug.toLowerCase() === slug);
    if (!found) {
      return {
        error: `Không tìm thấy nguồn dữ liệu '${slug}'`,
        availableSlugs: ctx.dataSources.map((s) => s.slug),
      };
    }

    let parsedData: unknown = null;
    if (found.cachedDataJson) {
      try {
        parsedData = JSON.parse(found.cachedDataJson);
      } catch {
        parsedData = found.cachedDataJson;
      }
    }

    if (keyword && Array.isArray(parsedData)) {
      parsedData = parsedData.filter((item) =>
        JSON.stringify(item).toLowerCase().includes(keyword),
      );
    }

    return {
      slug: found.slug,
      name: found.name,
      sourceType: found.sourceType,
      lastSyncedAt: found.lastSyncedAt,
      lastStatus: found.lastStatus,
      preview: found.cachedPreview,
      data: Array.isArray(parsedData) ? parsedData.slice(0, 60) : parsedData,
    };
  },
};

export const calculate3dPrintQuoteTool: NkiToolDefinition = {
  name: "calculate_3d_print_quote",
  description:
    "Tính báo giá gia công In 3D (FDM hoặc Resin) chuẩn của NKI Corp dựa trên mã vật liệu, số gram nhựa/resin, số giờ chạy máy, số lượng bản in và mức xử lý hậu kỳ.",
  parameters: {
    type: "object",
    properties: {
      materialCode: {
        type: "string",
        description:
          "Mã vật liệu: PLA_PLUS, PETG, ABS, ASA, TPU_95A, RESIN_8K, hoặc RESIN_TOUGH",
      },
      weightGrams: {
        type: "number",
        description: "Trọng lượng 1 sản phẩm sau khi cắt lớp (gram), kể cả support",
      },
      printHours: {
        type: "number",
        description: "Thời gian máy chạy ước tính cho 1 sản phẩm (giờ)",
      },
      quantity: {
        type: "number",
        description: "Số lượng sản phẩm khách đặt in",
      },
      postProcessing: {
        type: "string",
        description:
          "Mức hậu kỳ: basic (gọt sạch support & sấy UV chuẩn), sanded (chà nhám mịn chuẩn sơn), urgent (ưu tiên lấy gấp trong ngày)",
      },
    },
    required: ["materialCode", "weightGrams", "printHours", "quantity"],
  },
  execute(args) {
    const code = String(args.materialCode ?? "PLA_PLUS").toUpperCase();
    const material =
      CATALOG_3D_MATERIALS.find((m) => m.code === code) ?? CATALOG_3D_MATERIALS[0];
    const weightGrams = Math.max(1, Number(args.weightGrams ?? 50));
    const printHours = Math.max(0.2, Number(args.printHours ?? 1.5));
    const quantity = Math.max(1, Math.round(Number(args.quantity ?? 1)));
    const postProcessing = String(args.postProcessing ?? "basic");

    const materialCostUnit = weightGrams * material.pricePerGramVnd;
    const machineCostUnit = printHours * material.machineRatePerHourVnd;
    const setupAndPostFeeUnit =
      postProcessing === "sanded"
        ? 25000
        : postProcessing === "urgent"
          ? 35000
          : 10000;

    const rawUnitPrice = Math.max(
      35000,
      Math.round((materialCostUnit + machineCostUnit + setupAndPostFeeUnit) / 1000) *
        1000,
    );

    const discountRate =
      quantity >= 20 ? 0.15 : quantity >= 10 ? 0.1 : quantity >= 5 ? 0.05 : 0;
    const discountedUnitPrice =
      Math.round((rawUnitPrice * (1 - discountRate)) / 1000) * 1000;
    const totalVnd = discountedUnitPrice * quantity;
    const requiresVipApproval = quantity >= 20 || totalVnd >= 3000000;

    return {
      material: material.name,
      technology: material.technology,
      heatResistanceC: material.heatResistanceC,
      weightGramsPerUnit: weightGrams,
      printHoursPerUnit: printHours,
      quantity,
      discountAppliedPercent: discountRate * 100,
      unitPriceVnd: discountedUnitPrice,
      totalPriceVnd: totalVnd,
      packagingStandard:
        "Gọt sạch 100% chân support, sấy UV chuẩn (với Resin), bọc bóng khí 3 lớp hộp cứng, bảo hành gãy vỡ đổi 1:1 trong 24h",
      requiresVipApproval,
      approvalRuleHint: requiresVipApproval
        ? "Đơn hàng B2B / lô >= 20 sản phẩm hoặc >= 3.000.000đ: BẮT BUỘC gọi request_boss_approval với gateCode='vip_custom_quote' trước khi chốt giá cuối cho khách."
        : "Nằm trong khung giá lẻ chuẩn NKI, có thể gửi báo giá ngay.",
    };
  },
};

export const lookup3dSparePartsTool: NkiToolDefinition = {
  name: "lookup_3d_spare_parts",
  description:
    "Tra cứu tồn kho, giá bán và độ tương thích đời máy in 3D cho các phụ kiện & nhựa in của NKI Corp (Nozzle, PEI, Hotend, PLA+, PETG...).",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Từ khóa tìm kiếm tên linh kiện, mã SKU hoặc tên máy in (VD: Bambu Lab, P1S, nozzle, PEI, PETG, Creality...). Để trống để xem toàn bộ kho.",
      },
    },
  },
  execute(args) {
    const q = String(args.query ?? "")
      .trim()
      .toLowerCase();
    const matches = !q
      ? CATALOG_3D_PARTS
      : CATALOG_3D_PARTS.filter(
          (item) =>
            item.sku.toLowerCase().includes(q) ||
            item.name.toLowerCase().includes(q) ||
            item.compatiblePrinters.some((p) => p.toLowerCase().includes(q)),
        );

    return {
      matchedCount: matches.length,
      items: matches.map((m) => ({
        ...m,
        lowStockWarning: m.stockQty <= m.minAlertQty,
      })),
    };
  },
};

export const calculateFnbOrderComboTool: NkiToolDefinition = {
  name: "calculate_fnb_order_combo",
  description:
    "Tính tiền đơn hàng / tư vấn combo Trà sữa Thái & Đồ ăn vặt của NKI Corp, kèm hướng dẫn quy chuẩn đóng gói tách đá theo khoảng cách ship.",
  parameters: {
    type: "object",
    properties: {
      items: {
        type: "array",
        description:
          "Danh sách mã món và số lượng (TST-DO, TST-XANH, AV-BTT, AV-CGST, AV-CVCMT, CB-VP4, CB-PARTY6)",
        items: {
          type: "object",
          properties: {
            code: { type: "string" },
            qty: { type: "number" },
          },
          required: ["code", "qty"],
        },
      },
      distanceKm: {
        type: "number",
        description: "Khoảng cách giao hàng ước tính (km)",
      },
    },
    required: ["items"],
  },
  execute(args) {
    const rawItems = Array.isArray(args.items)
      ? (args.items as Array<{ code?: string; qty?: number }>)
      : [];
    const distanceKm = Number(args.distanceKm ?? 2.5);

    const lineItems = rawItems
      .map((entry) => {
        const menu = CATALOG_FNB_MENU.find(
          (m) => m.code.toUpperCase() === String(entry.code ?? "").toUpperCase(),
        );
        if (!menu) return null;
        const qty = Math.max(1, Math.round(Number(entry.qty ?? 1)));
        return {
          code: menu.code,
          name: menu.name,
          qty,
          unitPriceVnd: menu.priceVnd,
          subtotalVnd: menu.priceVnd * qty,
          requiresSeparateIce: menu.requiresSeparateIceFarDelivery,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const totalPortions = lineItems.reduce((acc, i) => acc + i.qty, 0);
    const subtotalVnd = lineItems.reduce((acc, i) => acc + i.subtotalVnd, 0);
    const shippingFeeVnd =
      subtotalVnd >= 200000
        ? 0
        : distanceKm <= 2
          ? 12000
          : Math.round((distanceKm * 5500) / 1000) * 1000;

    const needsSeparateIceBag =
      distanceKm >= 2 && lineItems.some((i) => i.requiresSeparateIce);
    const requiresVipApproval = totalPortions >= 30 || subtotalVnd >= 1500000;

    return {
      lineItems,
      menuCatalogAvailable: CATALOG_FNB_MENU,
      distanceKm,
      subtotalVnd,
      shippingFeeVnd,
      grandTotalVnd: subtotalVnd + shippingFeeVnd,
      packagingChecklist: [
        ...(needsSeparateIceBag
          ? [
              "BẮT BUỘC đóng túi đá riêng 100% các ly Trà sữa Thái (giao >= 2km) để giữ cốt trà đậm vị không bị loãng.",
            ]
          : ["Giao gần (< 2km): có thể để chung đá hoặc tách đá theo ghi chú khách."]),
        "Tách riêng hũ sốt bánh tráng / mắm tỏi và lót giấy thấm dầu cho món chiên nóng giòn.",
      ],
      requiresVipApproval,
      approvalRuleHint: requiresVipApproval
        ? "Đơn đặt sỉ sự kiện/văn phòng lớn: BẮT BUỘC gọi request_boss_approval (gateCode='vip_custom_quote') trước khi cam kết chiết khấu riêng."
        : "Đơn tiêu chuẩn trong khung giá niêm yết NKI.",
    };
  },
};

export const readNkiKnowledgeTool: NkiToolDefinition = {
  name: "read_nki_knowledge",
  description:
    "Đọc tài liệu chuẩn trong Kho Tri thức NKI Corp: brandAndProducts, competitorWatchlist, buyerVoiceDictionary, fbIgTiktokPlaybook, escalationAndApprovalRules, hoặc morningPageSample.",
  parameters: {
    type: "object",
    properties: {
      docKey: {
        type: "string",
        description:
          "Tên tài liệu: brandAndProducts | competitorWatchlist | buyerVoiceDictionary | fbIgTiktokPlaybook | escalationAndApprovalRules | morningPageSample",
      },
    },
    required: ["docKey"],
  },
  execute(args) {
    const key = String(args.docKey ?? "brandAndProducts") as KnowledgeDocKey;
    const allowed: KnowledgeDocKey[] = [
      "brandAndProducts",
      "competitorWatchlist",
      "buyerVoiceDictionary",
      "fbIgTiktokPlaybook",
      "escalationAndApprovalRules",
      "morningPageSample",
    ];
    const safeKey = allowed.includes(key) ? key : "brandAndProducts";
    return {
      docKey: safeKey,
      content: readKnowledgeDoc(safeKey),
    };
  },
};

export const readBusinessKpisTool: NkiToolDefinition = {
  name: "read_business_kpis",
  description:
    "Đọc số liệu KPI mới nhất của 2 mảng F&B và Kỹ thuật 3D trên NKI Corp Hub (số đơn đạt được, mục tiêu tháng, chi tiêu Ads, CPA).",
  parameters: {
    type: "object",
    properties: {},
  },
  execute(_args, ctx) {
    return {
      kpis: ctx.kpis,
      escalationGates: ESCALATION_GATES,
    };
  },
};

export const requestBossApprovalTool: NkiToolDefinition = {
  name: "request_boss_approval",
  description:
    "Trình Ban Giám đốc NKI Corp phê duyệt (Human-in-the-Loop) khi gặp 1 trong 8 điểm dừng bắt buộc: xuất bản Ads mới, phản công đối thủ, cam kết giá/tồn kho, tăng ngân sách, đơn sỉ VIP, khiếu nại khách, chậm KPI >25%, hoặc cảnh báo tài khoản Ads.",
  parameters: {
    type: "object",
    properties: {
      gateCode: {
        type: "string",
        description:
          "Mã cổng kiểm duyệt: ad_ready_to_launch | competitor_slip | claim_verification | winner_budget_increase | vip_custom_quote | angry_complaint | behind_goal_pace | ad_account_health",
      },
      severity: {
        type: "string",
        description: "Mức độ ưu tiên: medium | high | critical",
      },
      title: {
        type: "string",
        description: "Tiêu đề ngắn gọn hiển thị trên thẻ chờ Sếp duyệt",
      },
      summary: {
        type: "string",
        description: "Tóm tắt lý do, bối cảnh và số liệu liên quan",
      },
      proposedAction: {
        type: "string",
        description: "Hành động cụ thể sẽ thực hiện ngay khi Sếp bấm Approve",
      },
    },
    required: ["gateCode", "title", "summary", "proposedAction"],
  },
  execute(args, ctx) {
    const validGates = Object.keys(ESCALATION_GATES) as ApprovalGateCode[];
    const rawGate = String(args.gateCode ?? "ad_ready_to_launch") as ApprovalGateCode;
    const gateCode = validGates.includes(rawGate) ? rawGate : "ad_ready_to_launch";
    const rawSeverity = String(args.severity ?? ESCALATION_GATES[gateCode].severity);
    const severity =
      rawSeverity === "medium" || rawSeverity === "critical" ? rawSeverity : "high";

    ctx.requestApproval({
      gateCode,
      severity,
      title: String(args.title ?? "Yêu cầu phê duyệt từ Agent"),
      summary: String(args.summary ?? ""),
      proposedAction: String(args.proposedAction ?? ""),
    });

    return {
      status: "approval_queued_for_boss",
      gateCode,
      message:
        "Đã gửi thẻ chờ phê duyệt lên Hộp thư 'Cần Sếp Duyệt' trên NKI Corp Hub. Công việc sẽ tự động chuyển sang trạng thái chờ Sếp xác nhận.",
    };
  },
};

export const delegateSubtaskTool: NkiToolDefinition = {
  name: "delegate_subtask",
  description:
    "Dành cho Agent cấp quản lý (cmo, coo-ops) tạo công việc con và giao trực tiếp cho Agent chuyên môn cấp dưới trên cùng NKI Corp Hub.",
  parameters: {
    type: "object",
    properties: {
      toAgentSlug: {
        type: "string",
        description: "Slug của Agent nhận việc trên NKI Corp Hub",
      },
      title: {
        type: "string",
        description: "Tiêu đề công việc con rõ ràng",
      },
      description: {
        type: "string",
        description: "Đề bài chi tiết, đầu vào và tiêu chí nghiệm thu",
      },
      businessLine: {
        type: "string",
        description: "fnb | printing_3d | shared",
      },
      priority: {
        type: "string",
        description: "low | normal | high | urgent",
      },
    },
    required: ["toAgentSlug", "title", "description"],
  },
  execute(args, ctx) {
    const toAgentSlug = String(args.toAgentSlug ?? "").trim();
    const rawLine = String(args.businessLine ?? ctx.task.businessLine);
    const businessLine: BusinessLine =
      rawLine === "fnb" || rawLine === "printing_3d" ? rawLine : "shared";
    const rawPriority = String(args.priority ?? "normal");
    const priority: TaskPriority =
      rawPriority === "low" || rawPriority === "high" || rawPriority === "urgent"
        ? rawPriority
        : "normal";

    ctx.delegateSubtask({
      toAgentSlug,
      title: String(args.title ?? "Công việc phối hợp"),
      description: String(args.description ?? ""),
      businessLine,
      priority,
    });

    return {
      status: "delegated",
      toAgentSlug,
      message: `Đã tạo và đẩy công việc sang hàng đợi của '${toAgentSlug}' trên NKI Corp Hub.`,
    };
  },
};

export const ALL_NKI_TOOLS: Record<string, NkiToolDefinition> = {
  [fetchLiveUrlTool.name]: fetchLiveUrlTool,
  [queryDataSourceTool.name]: queryDataSourceTool,
  [calculate3dPrintQuoteTool.name]: calculate3dPrintQuoteTool,
  [lookup3dSparePartsTool.name]: lookup3dSparePartsTool,
  [calculateFnbOrderComboTool.name]: calculateFnbOrderComboTool,
  [readNkiKnowledgeTool.name]: readNkiKnowledgeTool,
  [readBusinessKpisTool.name]: readBusinessKpisTool,
  [requestBossApprovalTool.name]: requestBossApprovalTool,
  [delegateSubtaskTool.name]: delegateSubtaskTool,
};
