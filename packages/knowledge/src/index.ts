import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const KNOWLEDGE_DOCS_DIR = path.resolve(__dirname, "../docs");

export const KNOWLEDGE_DOC_FILES = {
  brandAndProducts: "01-brand-and-products.md",
  competitorWatchlist: "02-competitor-watchlist.md",
  buyerVoiceDictionary: "03-buyer-voice-dictionary.md",
  fbIgTiktokPlaybook: "04-fb-ig-tiktok-playbook.md",
  escalationAndApprovalRules: "05-escalation-and-approval-rules.md",
  morningPageSample: "06-morning-page-sample.md",
} as const;

export type KnowledgeDocKey = keyof typeof KNOWLEDGE_DOC_FILES;

export function readKnowledgeDoc(key: KnowledgeDocKey): string {
  const filePath = path.join(KNOWLEDGE_DOCS_DIR, KNOWLEDGE_DOC_FILES[key]);
  return fs.readFileSync(filePath, "utf-8");
}

export function loadAllKnowledgeDocs(): Record<KnowledgeDocKey, string> {
  return {
    brandAndProducts: readKnowledgeDoc("brandAndProducts"),
    competitorWatchlist: readKnowledgeDoc("competitorWatchlist"),
    buyerVoiceDictionary: readKnowledgeDoc("buyerVoiceDictionary"),
    fbIgTiktokPlaybook: readKnowledgeDoc("fbIgTiktokPlaybook"),
    escalationAndApprovalRules: readKnowledgeDoc("escalationAndApprovalRules"),
    morningPageSample: readKnowledgeDoc("morningPageSample"),
  };
}

export interface PrintMaterialSpec {
  code: string;
  name: string;
  technology: "FDM" | "Resin";
  pricePerGramVnd: number;
  machineRatePerHourVnd: number;
  heatResistanceC: number;
  bestFor: string;
}

export const CATALOG_3D_MATERIALS: PrintMaterialSpec[] = [
  {
    code: "PLA_PLUS",
    name: "Nhựa PLA+ Sấy Khô Chân Không",
    technology: "FDM",
    pricePerGramVnd: 600,
    machineRatePerHourVnd: 12000,
    heatResistanceC: 55,
    bestFor: "Mô hình kiến trúc, đồ án sinh viên, vỏ hộp trong nhà, decor sắc nét",
  },
  {
    code: "PETG",
    name: "Nhựa Kỹ Thuật PETG Chịu Lực",
    technology: "FDM",
    pricePerGramVnd: 750,
    machineRatePerHourVnd: 15000,
    heatResistanceC: 75,
    bestFor: "Vỏ mạch điện tử IoT, gá kẹp cơ khí, chi tiết ngoài trời nhẹ, dẻo dai",
  },
  {
    code: "ABS",
    name: "Nhựa Kỹ Thuật ABS Chịu Nhiệt",
    technology: "FDM",
    pricePerGramVnd: 850,
    machineRatePerHourVnd: 18000,
    heatResistanceC: 95,
    bestFor: "Phụ tùng máy in Voron, chi tiết khoang động cơ/nhiệt độ cao",
  },
  {
    code: "ASA",
    name: "Nhựa ASA Kháng Tia UV Ngoài Trời",
    technology: "FDM",
    pricePerGramVnd: 1000,
    machineRatePerHourVnd: 20000,
    heatResistanceC: 100,
    bestFor: "Phụ kiện xe hơi/xe máy, hộp cảm biến phơi nắng mưa dài ngày",
  },
  {
    code: "TPU_95A",
    name: "Nhựa Dẻo Đàn Hồi TPU 95A",
    technology: "FDM",
    pricePerGramVnd: 1200,
    machineRatePerHourVnd: 22000,
    heatResistanceC: 80,
    bestFor: "Gioăng chống rung, đệm cao su, ốp bảo vệ drone/thiết bị",
  },
  {
    code: "RESIN_8K",
    name: "Resin 8K Siêu Chi Tiết (Sấy UV Chuẩn)",
    technology: "Resin",
    pricePerGramVnd: 2400,
    machineRatePerHourVnd: 25000,
    heatResistanceC: 60,
    bestFor: "Tượng figure, mẫu trang sức, nha khoa, chi tiết siêu nhỏ mịn tuyệt đối",
  },
  {
    code: "RESIN_TOUGH",
    name: "Resin ABS-Like Tough Chống Giòn Vỡ",
    technology: "Resin",
    pricePerGramVnd: 3200,
    machineRatePerHourVnd: 28000,
    heatResistanceC: 75,
    bestFor: "Mẫu thử R&D cần cả độ mịn cao lẫn lắp ghép khớp ngàm không gãy",
  },
];

export interface SparePart3DItem {
  sku: string;
  name: string;
  compatiblePrinters: string[];
  priceVnd: number;
  stockQty: number;
  minAlertQty: number;
}

export const CATALOG_3D_PARTS: SparePart3DItem[] = [
  {
    sku: "NOZ-HS-04-BBL",
    name: "Đầu phun Nozzle Thép Cứng 0.4mm Bambu Lab",
    compatiblePrinters: ["Bambu Lab P1P", "Bambu Lab P1S", "Bambu Lab X1C", "Bambu Lab A1"],
    priceVnd: 185000,
    stockQty: 24,
    minAlertQty: 10,
  },
  {
    sku: "NOZ-BR-04-V6",
    name: "Đầu phun Đồng Thau 0.4mm Chuẩn V6 / K1 / Ender",
    compatiblePrinters: ["Creality K1", "Ender 3 V3", "Voron 2.4", "Prusa MK4"],
    priceVnd: 45000,
    stockQty: 60,
    minAlertQty: 15,
  },
  {
    sku: "PEI-TEX-256",
    name: "Tấm Bàn Nhiệt PEI Nhám Vàng 256x256mm Hai Mặt",
    compatiblePrinters: ["Bambu Lab P1S", "Bambu Lab X1C", "Bambu Lab A1"],
    priceVnd: 320000,
    stockQty: 14,
    minAlertQty: 5,
  },
  {
    sku: "HOTEND-BBL-P1S",
    name: "Cụm Hotend Full Bộ Kèm Quạt & Cảm Biến Nhiệt P1S",
    compatiblePrinters: ["Bambu Lab P1P", "Bambu Lab P1S"],
    priceVnd: 490000,
    stockQty: 8,
    minAlertQty: 4,
  },
  {
    sku: "FIL-PLA-DRY1KG",
    name: "Cuộn Nhựa PLA+ NKI Sấy Khô Hút Chân Không Kép 1kg",
    compatiblePrinters: ["Mọi máy FDM 1.75mm"],
    priceVnd: 215000,
    stockQty: 42,
    minAlertQty: 12,
  },
  {
    sku: "FIL-PETG-DRY1KG",
    name: "Cuộn Nhựa PETG Kỹ Thuật Sấy Khô 1kg",
    compatiblePrinters: ["Mọi máy FDM 1.75mm"],
    priceVnd: 235000,
    stockQty: 30,
    minAlertQty: 10,
  },
];

export interface FnbMenuItem {
  code: string;
  name: string;
  category: "tra-sua-thai" | "an-vat" | "combo";
  priceVnd: number;
  requiresSeparateIceFarDelivery: boolean;
  highlights: string;
}

export const CATALOG_FNB_MENU: FnbMenuItem[] = [
  {
    code: "TST-DO",
    name: "Trà Sữa Thái Đỏ Cốt Trà Ủ Đậm",
    category: "tra-sua-thai",
    priceVnd: 28000,
    requiresSeparateIceFarDelivery: true,
    highlights: "Đậm trà thơm nức, ít ngọt vẫn béo vừa, đóng túi đá riêng khi giao > 2km",
  },
  {
    code: "TST-XANH",
    name: "Trà Sữa Thái Xanh Cốt Trà Ủ Đậm",
    category: "tra-sua-thai",
    priceVnd: 28000,
    requiresSeparateIceFarDelivery: true,
    highlights: "Thơm dịu lá dứa & trà xanh Thái, không gắt mùi bột kem",
  },
  {
    code: "AV-BTT",
    name: "Bánh Tráng Trộn / Cuộn Sốt Thần Thánh",
    category: "an-vat",
    priceVnd: 25000,
    requiresSeparateIceFarDelivery: false,
    highlights: "Sốt tách riêng giữ bánh dẻo ngon, topping khô bò trứng cút đầy đặn",
  },
  {
    code: "AV-CGST",
    name: "Chân Gà Rút Xương Sả Tắc Sốt Thái",
    category: "an-vat",
    priceVnd: 49000,
    requiresSeparateIceFarDelivery: false,
    highlights: "Giòn sần sật, chua cay đậm vị tắc tươi sả ớt",
  },
  {
    code: "AV-CVCMT",
    name: "Cá Viên Chiên Nước Mắm Tỏi Ớt",
    category: "an-vat",
    priceVnd: 35000,
    requiresSeparateIceFarDelivery: false,
    highlights: "Chiên ráo dầu nóng giòn, đảo sốt mắm tỏi kẹo thơm lừng",
  },
  {
    code: "CB-VP4",
    name: "Combo Xế Chiều Văn Phòng (4 Ly Trà Thái + 2 Phần Ăn Vặt)",
    category: "combo",
    priceVnd: 165000,
    requiresSeparateIceFarDelivery: true,
    highlights: "Tiết kiệm 17.000đ so với gọi lẻ, miễn phí đóng túi đá riêng từng ly",
  },
  {
    code: "CB-PARTY6",
    name: "Combo Tụ Tập Hội Bạn (6 Ly Trà Thái + Chân Gà + Bánh Tráng + Cá Viên)",
    category: "combo",
    priceVnd: 259000,
    requiresSeparateIceFarDelivery: true,
    highlights: "Tiết kiệm 32.000đ, đóng thùng giữ nhiệt nóng/lạnh tách biệt",
  },
];

export const ESCALATION_GATES = {
  ad_ready_to_launch: {
    code: "ad_ready_to_launch",
    number: 1,
    label: "Duyệt xuất bản bài đăng / bật Ads mới",
    severity: "high",
  },
  competitor_slip: {
    code: "competitor_slip",
    number: 2,
    label: "Duyệt nội dung phản công biến động đối thủ",
    severity: "medium",
  },
  claim_verification: {
    code: "claim_verification",
    number: 3,
    label: "Xác minh cam kết giá / khuyến mãi / thông số kỹ thuật",
    severity: "high",
  },
  winner_budget_increase: {
    code: "winner_budget_increase",
    number: 4,
    label: "Đề xuất tăng ngân sách vượt hạn mức",
    severity: "high",
  },
  vip_custom_quote: {
    code: "vip_custom_quote",
    number: 5,
    label: "Đơn hàng B2B / Lô In 3D lớn (>= 20 sp) / Tiệc sỉ F&B",
    severity: "critical",
  },
  angry_complaint: {
    code: "angry_complaint",
    number: 6,
    label: "Phản hồi tiêu cực / Khiếu nại khách hàng",
    severity: "critical",
  },
  behind_goal_pace: {
    code: "behind_goal_pace",
    number: 7,
    label: "Cảnh báo chậm tiến độ mục tiêu tuần > 25%",
    severity: "high",
  },
  ad_account_health: {
    code: "ad_account_health",
    number: 8,
    label: "Cảnh báo sức khỏe tài khoản quảng cáo Meta/TikTok",
    severity: "critical",
  },
} as const;

export type EscalationGateCode = keyof typeof ESCALATION_GATES;
