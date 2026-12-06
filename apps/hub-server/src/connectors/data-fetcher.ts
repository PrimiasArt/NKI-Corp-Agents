import type { DataSourceRecord } from "@nki/protocol";

export interface SyncFetchResult {
  preview: string;
  data: unknown;
  rowCount: number;
  kpiPatches?: Array<{
    businessLine: "fnb" | "printing_3d";
    ordersAchieved?: number;
    ordersTarget?: number;
    adSpendVnd?: number;
    adBudgetVnd?: number;
    paceStatus?: string;
  }>;
}

/**
 * Chuyển đổi mọi dạng link Google Sheets (edit, view, gid) sang link xuất CSV trực tiếp.
 */
export function normalizeGoogleSheetCsvUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const sheetMatch = trimmed.match(
    /docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/,
  );
  if (!sheetMatch) return trimmed;

  if (trimmed.includes("/export?") || trimmed.includes("output=csv")) {
    return trimmed;
  }

  const sheetId = sheetMatch[1];
  const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
  const gidParam = gidMatch ? `&gid=${gidMatch[1]}` : "";
  return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gidParam}`;
}

/**
 * Bộ phân tích CSV chuẩn RFC-4180 thành mảng đối tượng JSON theo dòng tiêu đề đầu tiên.
 */
export function parseCsvToObjects(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField.trim());
      currentField = "";
    } else if (ch === "\n" || (ch === "\r" && next === "\n")) {
      if (ch === "\r") i++;
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else if (ch !== "\r") {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      rows.push(currentRow);
    }
  }

  if (rows.length === 0) return [];
  const headers = rows[0].map((h, idx) => h || `col_${idx + 1}`);
  return rows.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? "";
    });
    return obj;
  });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function extractCleanWebpageContent(html: string, url: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDescMatch =
    html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i,
    ) ??
    html.match(
      /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i,
    );

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRegex.exec(html)) !== null && headings.length < 15) {
    const text = decodeHtmlEntities(hm[1].replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (text) headings.push(text);
  }

  const stripped = decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();

  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim())
    : url;
  const description = metaDescMatch
    ? decodeHtmlEntities(metaDescMatch[1].replace(/\s+/g, " ").trim())
    : "";

  return {
    url,
    title,
    description,
    headings,
    textExcerpt: stripped.slice(0, 6000),
  };
}

function parseNumberSafe(val: unknown): number | undefined {
  if (val === undefined || val === null || val === "") return undefined;
  const cleaned = String(val).replace(/[^\d.-]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

export function extractKpiPatchesFromRecords(
  records: Array<Record<string, unknown>>,
): SyncFetchResult["kpiPatches"] {
  const patches: NonNullable<SyncFetchResult["kpiPatches"]> = [];

  for (const row of records) {
    const normalized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      normalized[k.trim().toLowerCase()] = v;
    }

    const rawLine = String(
      normalized.business_line ??
        normalized.businessline ??
        normalized.mang ??
        normalized["mảng"] ??
        "",
    ).toLowerCase();

    let businessLine: "fnb" | "printing_3d" | null = null;
    if (rawLine.includes("fnb") || rawLine.includes("trà") || rawLine.includes("f&b")) {
      businessLine = "fnb";
    } else if (rawLine.includes("3d") || rawLine.includes("in")) {
      businessLine = "printing_3d";
    }
    if (!businessLine) continue;

    const ordersAchieved = parseNumberSafe(
      normalized.orders_achieved ??
        normalized.ordersachieved ??
        normalized.so_don ??
        normalized["số đơn"] ??
        normalized.orders,
    );
    const ordersTarget = parseNumberSafe(
      normalized.orders_target ??
        normalized.orderstarget ??
        normalized.muc_tieu ??
        normalized["mục tiêu"] ??
        normalized.target,
    );
    const adSpendVnd = parseNumberSafe(
      normalized.ad_spend_vnd ??
        normalized.adspendvnd ??
        normalized.chi_phi_ads ??
        normalized["chi tiêu ads"] ??
        normalized.spend,
    );
    const adBudgetVnd = parseNumberSafe(
      normalized.ad_budget_vnd ??
        normalized.adbudgetvnd ??
        normalized.ngan_sach ??
        normalized["ngân sách"] ??
        normalized.budget,
    );
    const paceStatusRaw =
      normalized.pace_status ??
      normalized.pacestatus ??
      normalized.trang_thai ??
      normalized["nhịp độ"];

    patches.push({
      businessLine,
      ...(ordersAchieved !== undefined ? { ordersAchieved } : {}),
      ...(ordersTarget !== undefined ? { ordersTarget } : {}),
      ...(adSpendVnd !== undefined ? { adSpendVnd } : {}),
      ...(adBudgetVnd !== undefined ? { adBudgetVnd } : {}),
      ...(typeof paceStatusRaw === "string" && paceStatusRaw.trim()
        ? { paceStatus: paceStatusRaw.trim() }
        : {}),
    });
  }

  return patches;
}

export async function syncExternalDataSource(
  source: DataSourceRecord,
): Promise<SyncFetchResult> {
  if (source.sourceType === "incoming_webhook") {
    const existing = source.cachedDataJson
      ? (JSON.parse(source.cachedDataJson) as unknown[])
      : [];
    const arr = Array.isArray(existing) ? existing : [existing];
    return {
      preview:
        source.cachedPreview ??
        `Đầu nhận Webhook sẵn sàng. Đã lưu ${arr.length} sự kiện đẩy về.`,
      data: arr,
      rowCount: arr.length,
    };
  }

  if (!source.url.trim()) {
    throw new Error("URL nguồn dữ liệu không được để trống");
  }

  let customHeaders: Record<string, string> = {};
  if (source.headersJson?.trim()) {
    try {
      const parsed = JSON.parse(source.headersJson) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string") customHeaders[k] = v;
      }
    } catch {
      throw new Error("Headers JSON không hợp lệ");
    }
  }

  const targetUrl =
    source.sourceType === "google_sheets_csv"
      ? normalizeGoogleSheetCsvUrl(source.url)
      : source.url.trim();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(targetUrl, {
      method: source.sourceType === "rest_json_api" ? source.method : "GET",
      headers: {
        "User-Agent": "NKI-Corp-Hub-Connector/2.0",
        Accept:
          source.sourceType === "rest_json_api"
            ? "application/json, text/plain, */*"
            : "text/csv, text/html, application/xhtml+xml, */*",
        ...customHeaders,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const bodyText = await response.text();

    if (source.sourceType === "google_sheets_csv") {
      const rows = parseCsvToObjects(bodyText);
      const sampleHeaders = rows[0] ? Object.keys(rows[0]).join(", ") : "Trống";
      const kpiPatches =
        source.syncTarget === "kpis"
          ? extractKpiPatchesFromRecords(rows)
          : undefined;

      return {
        preview: `Đã đồng bộ ${rows.length} dòng từ Google Sheets (Cột: ${sampleHeaders})`,
        data: rows.slice(0, 200),
        rowCount: rows.length,
        kpiPatches,
      };
    }

    if (source.sourceType === "webpage_url") {
      const extracted = extractCleanWebpageContent(bodyText, targetUrl);
      return {
        preview: `[${extracted.title}] ${extracted.description || extracted.textExcerpt.slice(0, 180)}`,
        data: extracted,
        rowCount: 1,
      };
    }

    // rest_json_api
    let jsonData: unknown;
    try {
      jsonData = JSON.parse(bodyText);
    } catch {
      jsonData = { rawText: bodyText.slice(0, 5000) };
    }

    const records: Array<Record<string, unknown>> = Array.isArray(jsonData)
      ? (jsonData as Array<Record<string, unknown>>)
      : Array.isArray((jsonData as { data?: unknown })?.data)
        ? ((jsonData as { data: Array<Record<string, unknown>> }).data)
        : typeof jsonData === "object" && jsonData !== null
          ? [jsonData as Record<string, unknown>]
          : [];

    const kpiPatches =
      source.syncTarget === "kpis"
        ? extractKpiPatchesFromRecords(records)
        : undefined;

    return {
      preview: `API trả về thành công (${records.length} bản ghi JSON)`,
      data: Array.isArray(jsonData) ? jsonData.slice(0, 200) : jsonData,
      rowCount: records.length,
      kpiPatches,
    };
  } finally {
    clearTimeout(timeout);
  }
}
