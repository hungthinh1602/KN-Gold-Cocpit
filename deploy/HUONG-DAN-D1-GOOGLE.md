# Cài đặt tài khoản thành viên: Cloudflare D1 + đăng nhập Google + duyệt khách KN

Làm một lần, theo thứ tự. Cần: tài khoản Cloudflare (miễn phí là đủ), tài khoản Google Cloud, một tên miền chạy HTTPS cho web.

## 1. Tạo database D1 và Worker

Trên máy có Node.js (laptop hoặc VPS):

```bash
cd cloudflare/d1-proxy
npm install
npx wrangler login                     # mở trình duyệt, đăng nhập Cloudflare
npx wrangler d1 create kn-gold         # in ra database_id
```

1. Mở `wrangler.toml`, dán `database_id` vào dòng `database_id = "..."`.
2. Tạo bảng: `npm run schema` (chạy `schema.sql` lên D1 thật). Server cũng tự tạo bảng khi khởi động nên bước này có thể bỏ qua.
3. Đặt khóa bí mật (chuỗi ngẫu nhiên, **ít nhất 24 ký tự**, ví dụ tạo bằng `openssl rand -hex 32`):
   `npx wrangler secret put PROXY_SECRET`
4. Đưa Worker lên: `npm run deploy`. Lệnh in ra địa chỉ dạng `https://kn-d1-proxy.<tai-khoan>.workers.dev`.
5. Thử: mở `https://kn-d1-proxy.<tai-khoan>.workers.dev/health` → thấy `{"ok":true}`.

Điền vào `.env` của server:

```
D1_MODE=worker
D1_WORKER_URL=https://kn-d1-proxy.<tai-khoan>.workers.dev
D1_WORKER_SECRET=<đúng chuỗi đã đặt ở bước 3>
```

Gói Free của Cloudflare giới hạn số lượt đọc/ghi D1 mỗi ngày. Server đã nhớ phiên đăng nhập trong RAM và chỉ ghi Lệnh Live khi có thay đổi để giữ lượt đọc thấp. Nếu đông người dùng, nâng lên gói Workers Paid (5 USD/tháng).
Có thể khôi phục dữ liệu về thời điểm cũ (Time Travel): `npx wrangler d1 time-travel restore kn-gold --timestamp=<thời điểm>`.

## 2. Tạo nút "Đăng nhập bằng Google"

1. Vào https://console.cloud.google.com → tạo project (ví dụ "KN Buong Lai Vang").
2. **APIs & Services → OAuth consent screen**: chọn *External*, điền tên app, email hỗ trợ, logo nếu muốn. Bấm *Publish app* để ai cũng đăng nhập được (không cần duyệt vì chỉ dùng email + tên).
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → loại *Web application*.
   - **Authorized JavaScript origins**: thêm địa chỉ web, ví dụ `https://app.kncoffeetrading.com` (phải là HTTPS + tên miền; Google không nhận địa chỉ IP). Khi thử trên máy có thể thêm `http://localhost:8788`.
   - Không cần "redirect URI".
4. Copy **Client ID** vào `.env`:

```
GOOGLE_CLIENT_ID=xxxxxxxx.apps.googleusercontent.com
ADMIN_EMAILS=email-cua-anh@gmail.com
PUBLIC_URL=https://app.kncoffeetrading.com
```

`ADMIN_EMAILS`: những Gmail này đăng nhập lần đầu là thành admin luôn, không cần sửa DB.

### HTTPS cho VPS Windows

Cách đơn giản nhất là **Cloudflare Tunnel** (không phải mở cổng trên VPS):
1. Đưa tên miền vào Cloudflare (đổi nameserver).
2. Cloudflare dashboard → Zero Trust → Networks → Tunnels → *Create a tunnel* → *Cloudflared* → đặt tên → chọn Windows → **copy dòng lệnh** `cloudflared.exe service install eyJ...` (chưa cần chạy).
3. Trên VPS bấm đúp **`deploy\DUA-LEN-ONLINE.bat`** → dán dòng lệnh vừa copy + gõ tên miền. Script tự: cài cloudflared thành dịch vụ Windows, ghi `PUBLIC_URL` + `HOST=127.0.0.1` vào `.env`, tắt cổng 80 riêng, hỏi tắt mật khẩu chung cũ, hỏi đóng cổng 80/8787/8788 trên tường lửa, rồi chạy lại server.
4. Quay lại Cloudflare, mục *Public Hostname*: `app.kncoffeetrading.com` → *HTTP* `localhost:8787` (script in đúng cổng).
5. Webhook TradingView đổi sang `https://app.kncoffeetrading.com/webhook?token=...` (TradingView nhận cổng 443).
6. (Nên làm) Cloudflare → *Security → WAF → Rate limiting rules*: giới hạn `/api/auth/` khoảng 20 lần / phút / IP.

## 3. Thông báo Telegram cho admin

Tạo một nhóm Telegram riêng cho admin/nhân viên duyệt khách, thêm bot vào, lấy chat id (dạng `-100…`):

```
TELEGRAM_BOT_TOKEN=...            (bot đang dùng cho tín hiệu)
TELEGRAM_ADMIN_CHAT_ID=-100xxxxxxxxxx
ADMIN_TELEGRAM_URL=https://t.me/ten_admin     (nút "Liên hệ admin" khách bấm)
IB_REGISTER_URL=https://...                   (link mở tài khoản sàn qua KN, tùy chọn)
```

**Không** dùng nhóm VIP làm `TELEGRAM_ADMIN_CHAT_ID`, vì tin nhắn có email khách. Nếu bỏ trống, server không gửi thông báo admin (vẫn duyệt được trên trang Quản trị).

## 4. Luồng hằng ngày

**Khách mới**: vào `/auth` → "Đăng nhập bằng Google" → tài khoản ở trạng thái *chờ duyệt* → màn hình chờ (khách có thể khai sàn + số TK). Bot gửi vào nhóm admin, kèm nút **🔎 Check link** (mở thẳng KN Portal với email khách) và **✅ Mở trang duyệt**.

**Admin duyệt**: tab ⚙ Quản trị → *Chờ duyệt* → bấm Check link, xem kết quả → chọn sàn/số TK (đã điền sẵn theo khách khai) → **Duyệt**. Trang của khách tự chuyển vào dashboard trong vòng 30 giây.
Từ chối: khách thấy lý do và có thể gửi lại thông tin.

**Nhập danh sách khách cũ**: Quản trị → *Nhập danh sách* → dán từ Excel/Google Sheets (dòng đầu là tiêu đề) hoặc chọn file CSV. Cột: `Email` (bắt buộc), `Họ tên`, `SĐT`, `Sàn`, `Số TK`, `Nhân viên`, `VIP`, `Hết hạn` (dd/mm/yyyy), `Ghi chú`. Khách được mở ngay, chưa có mật khẩu:
- email là Gmail → khách bấm "Đăng nhập bằng Google" là vào thẳng;
- muốn dùng mật khẩu → khách nhắn admin → Quản trị → *Thành viên* → **🔑 MK tạm** → sao chép tin nhắn gửi khách. Lần đầu đăng nhập, khách bắt buộc đặt mật khẩu mới.

Cũng có thể nhập bằng lệnh: `npm run import-users -w server -- duong-dan/file.csv`.

**Đổi mật khẩu**: tab 👤 Tài khoản → *Đổi mật khẩu* (tài khoản chỉ có Google thì là *Đặt mật khẩu*). Đổi xong, các thiết bị khác bị đăng xuất.

## 5. Khi có API của KN Portal

```
IB_CHECK_MODE=api
IB_CHECK_API_URL=https://kncoffeetrading.com/api/...
IB_CHECK_API_KEY=...
IB_INACTIVE_DAYS=60      ngừng giao dịch quá số ngày này → khóa
IB_RECHECK_DAYS=7        mỗi khách được kiểm tra lại sau số ngày này
```

Server gửi `POST` JSON `{ "email", "broker", "account" }` kèm `Authorization: Bearer <IB_CHECK_API_KEY>`. Dạng phản hồi mong đợi ghi ở đầu file `server/src/ib/verifier.ts`.
Khi bật:
- khách mới có "Đã có" ở bất kỳ sàn nào trong 5 sàn (và còn giao dịch) → **tự duyệt**, không cần admin;
- mỗi giờ server kiểm tra lại một nhóm khách đến hạn: rời hệ thống KN hoặc ngừng giao dịch quá `IB_INACTIVE_DAYS` ngày → **tự khóa** và báo nhóm admin. Khách quay lại giao dịch thì lần đăng nhập sau tự mở lại;
- API lỗi / không trả lời → không khóa ai, không mở ai (vẫn chờ admin).
Admin, và tài khoản được đánh dấu *miễn kiểm tra* (`ib_exempt`), không bị tự khóa.

Ở chế độ `manual`, hệ thống không tự khóa ai (không có dữ liệu giao dịch); admin khóa tay trong tab *Thành viên*.

## 6. Kiểm tra trên máy (không cần Cloudflare/Google thật)

```bash
cd server
npm run test:auth       # chạy toàn bộ luồng trên SQLite cục bộ, giả lập Google/Telegram/API
```

Muốn chạy thử web với DB cục bộ: đặt `D1_MODE=local` (dữ liệu nằm ở `server/data/local-d1.sqlite`).
