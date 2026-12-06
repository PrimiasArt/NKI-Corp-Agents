import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const customDir = path.resolve(__dirname, "../custom-agents");

const args = process.argv.slice(2);
const rawSlug = args[0];

if (!rawSlug) {
  console.log(`
🛠️  Cách tạo nhanh một Agent mới vào NKI Corp Hub:
   pnpm agent:new <slug> "<Tên Hiển Thị>" "<Chức Danh>" [marketing|operations|custom] [fnb|printing_3d|shared]

Ví dụ:
   pnpm agent:new shopee-sync "Trợ Lý Shopee 3D" "Đồng bộ Đơn & Đánh giá Shopee" operations printing_3d
`);
  process.exit(1);
}

const slug = rawSlug
  .toLowerCase()
  .replace(/[^a-z0-9-]/g, "-")
  .replace(/-+/g, "-")
  .replace(/^-|-$/g, "");

const name = args[1] || slug;
const title = args[2] || "Chuyên viên Tự động hóa NKI Corp";
const department =
  args[3] === "marketing" || args[3] === "operations" || args[3] === "executive"
    ? args[3]
    : "custom";
const businessLine =
  args[4] === "fnb" || args[4] === "printing_3d" ? args[4] : "shared";
const reportsTo =
  department === "marketing"
    ? "cmo"
    : department === "operations"
      ? "coo-ops"
      : "ceo";

fs.mkdirSync(customDir, { recursive: true });
const targetFile = path.join(customDir, `${slug}.ts`);

if (fs.existsSync(targetFile)) {
  console.error(`❌ Agent '${slug}' đã tồn tại tại: ${targetFile}`);
  process.exit(1);
}

const template = `import type { AgentDefinition } from "../engine/types.js";

const agent: AgentDefinition = {
  slug: ${JSON.stringify(slug)},
  name: ${JSON.stringify(name)},
  title: ${JSON.stringify(title)},
  department: ${JSON.stringify(department)},
  businessLine: ${JSON.stringify(businessLine)},
  reportsTo: ${JSON.stringify(reportsTo)},
  avatarEmoji: "✨",
  model: "gemini-4-hydrogen",
  description: ${JSON.stringify(`Agent tự động hóa chuyên trách: ${title}`)},
  tools: [
    "read_nki_knowledge",
    "read_business_kpis",
    "request_boss_approval",
  ],
  defaultRoutines: [],
  systemPrompt: \`Bạn là \${${JSON.stringify(name)}} (\${${JSON.stringify(title)}}) thuộc NKI Corp, báo cáo cho \${${JSON.stringify(reportsTo)}}.
Hãy thực hiện nhiệm vụ chính xác, ngắn gọn, tuân thủ 8 điểm dừng kiểm duyệt của NKI Corp (gọi request_boss_approval khi cần Sếp xác nhận).\`,
};

export default agent;
`;

fs.writeFileSync(targetFile, template, "utf-8");
console.log(`✅ Đã khởi tạo Agent mới thành công tại: ${targetFile}`);
console.log(
  `🚀 Nếu 'pnpm dev' đang chạy, Agent '${slug}' sẽ TỰ ĐỘNG kết nối và hiện Online ngay trên NKI Corp Hub!`,
);
