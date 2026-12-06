# NKI Corp & Agents — Hệ Điều Hành Trung Tâm & Đội Ngũ AI Tự Động Hóa

Hệ sinh thái **Monorepo độc lập 100%** được thiết kế chuyên biệt cho **NKI Corp**, vận hành đồng thời 2 mảng kinh doanh chủ lực:
1. **Mảng F&B:** Trà sữa Thái Đỏ/Xanh cốt trà ủ đậm (đóng túi đá riêng khi giao xa) & Đồ ăn vặt nóng giòn.
2. **Mảng Kỹ thuật 3D:** Dịch vụ gia công In 3D (FDM & Resin) báo giá 5 phút & Phụ linh kiện máy in 3D sẵn kho.

---

## 1. Cấu Trúc Kiến Trúc Monorepo

```text
NKI Corp & Agents/
├── packages/
│   ├── protocol/      # Hợp đồng dữ liệu dùng chung (Zod Schemas, Types, Giao thức WebSocket)
│   └── knowledge/     # Kho tri thức gốc NKI, Bảng giá Vật liệu/Linh kiện 3D, Menu F&B & 8 Cổng Duyệt
├── apps/
│   ├── hub-server/    # Trung tâm Điều hành NKI Corp Hub (Port 3200 · Node 24 SQLite · REST + WS + Cron)
│   ├── hub-web/       # Web Dashboard Điều hành NKI Corp (Port 5173 · React 19 · Real-time Streaming)
│   └── agents/        # Bộ máy NKI Agents (@google/genai Gemini 4 · Auto-Register · Kho Tools Nghiệp vụ)
└── scripts/
    └── dev-all.mjs    # Trình khởi chạy đồng bộ toàn hệ thống bằng 1 lệnh duy nhất
```

---

## 2. Khởi Chạy Nhanh (Quickstart)

Yêu cầu: **Node.js >= 24** và **pnpm**.

```bash
# 1. Cài đặt dependencies
pnpm install

# 2. Tạo file .env từ mẫu cấu hình (điền GEMINI_API_KEY để kích hoạt Gemini 4 Live)
cp .env.example .env

# 3. Chạy đồng thời Hub Server + Đội ngũ 7 Agents + Web Dashboard
pnpm dev
```

- **Web Dashboard NKI Corp Hub:** `http://127.0.0.1:5173`
- **Hub REST & WebSocket API:** `http://127.0.0.1:3200`

> Ngay cả khi chưa điền `GEMINI_API_KEY`, hệ thống vẫn tự động chạy ở **Chế độ Vận hành Định lượng Nội bộ** để bạn kiểm thử đầy đủ Báo giá In 3D, Tính đơn F&B tách đá, Giao việc chéo giữa các Agent và Luồng Phê duyệt 8 điểm dừng!

---

## 3. Đội Ngũ 7 Agents Khởi Đầu (Tự Động Điểm Danh Vào Hub)

| Phòng ban | Slug | Tên Hiển thị | Tự động hóa Cốt lõi |
| :--- | :--- | :--- | :--- |
| **Marketing** | `cmo` | CMO Đa Kênh | Điều phối chiến dịch FB/IG & TikTok, tự giao subtask cho cấp dưới |
| **Marketing** | `competitor-radar` | Competitor Radar | Quét đối thủ & ngôn từ người mua thật (Lịch tự động `06:00` sáng) |
| **Marketing** | `ad-studio` | Ad Studio | Viết kịch bản TikTok/Reels 20s & bài Ads Click-to-Messenger |
| **Marketing** | `morning-report` | Morning Report | Xuất bản báo cáo 1 trang NKI Morning Page (Lịch tự động `08:00` sáng) |
| **Vận hành** | `coo-ops` | COO Vận Hành | Điều phối quầy F&B & xưởng In 3D, kiểm kho chiều `17:30` |
| **Vận hành** | `quote-3d-engineer` | Kỹ Sư Báo Giá 3D | Tính giá FDM/Resin, tư vấn nhựa chịu nhiệt & tra cứu linh kiện 3D |
| **Vận hành** | `fnb-order-care` | Trợ Lý Đơn F&B | Tính combo Trà Thái/Ăn vặt, nhắc quy chuẩn đóng túi đá riêng |

---

## 4. Tạo Thêm Agent Mới & Kết Nối Dữ Liệu Thật (Không Cần Code)

1. **Tạo / Chỉnh sửa Agent trực tiếp trên Web Dashboard:**
   - Mở mục **🏛️ Sơ Đồ & Tạo Agent** -> Bấm **🤖 Tạo Agent Mới** để cấu hình Tên, Phòng ban, System Prompt, chọn Model Gemini 4 và cấp quyền công cụ. Agent mới tự động nạp nóng và hiện **Trực tuyến** ngay lập tức.
   - Hoặc tạo bằng CLI: `pnpm agent:new shopee-sync "Trợ Lý Shopee 3D" "Đồng bộ Đơn Shopee" operations printing_3d`.
2. **Liên kết Nguồn Dữ Liệu Thật (Thay thế hoàn toàn dữ liệu mẫu):**
   - Mở mục **🔌 Nguồn Dữ Liệu Thật** trên Dashboard để kết nối:
     - **📊 Google Sheets:** Dán link trang tính (mở quyền xem) để các Agent đọc trực tiếp hoặc đồng bộ tự động vào bảng KPI Morning Page.
     - **🌐 Trang Web / URL:** Dán link trang web/bảng giá đối thủ cần quét định kỳ (hoặc dán thẳng link `https://...` vào tin nhắn giao việc để Agent gọi `fetch_live_url`).
     - **🔌 REST JSON API:** Kết nối API phần mềm bán hàng / quảng cáo kèm Headers Token.
     - **⚡ Incoming Webhook:** Tự sinh endpoint `POST /api/webhooks/<slug>` nhận đơn đẩy về thời gian thực và tự đánh thức Agent phụ trách.

---

## 5. Kiểm Thử & Xác Minh

```bash
pnpm typecheck
pnpm test
pnpm build
```
