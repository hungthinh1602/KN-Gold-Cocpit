# KN Coffee Trading · Buồng Lái Vàng (React + Node.js)

Bản viết lại của `D:\Gold-Dashboard\gold_dashboard.py` (Python 1 file) sang **React + Node.js + TypeScript**.
Bản Python cũ vẫn chạy song song (cổng 8787) cho tới khi bản mới chạy đúng hết.

## Cấu trúc

```
buong-lai-vang/
├─ mt5-bridge/        Python nhỏ — CHỈ đọc MT5 (thư viện MetaTrader5 chỉ có cho Python)
│  └─ bridge.py       HTTP nội bộ 127.0.0.1:8790: /health /tick /rates /orders /positions /deals
├─ server/            Node.js + Express + TypeScript
│  └─ src/
│     ├─ index.ts     khởi động server, phục vụ /api + web/dist
│     ├─ config.ts    cấu hình (biến môi trường)
│     ├─ mt5/         client gọi mt5-bridge + kiểu dữ liệu
│     ├─ lib/         tiện ích: HTTP ra ngoài, lưu JSON, giờ VN
│     ├─ auth/        đăng nhập (cookie 30 ngày) + trang đăng nhập
│     ├─ macro/       vĩ mô: Yahoo/Treasury/spot, điểm thiên hướng, lịch kinh tế, tin tức
│     ├─ orders/      Lệnh Live: đọc tín hiệu, theo dõi nến M1, đồng bộ lệnh MT5
│     ├─ engines/     bộ máy phân tích (structure, smc, ict, crt, classic, lenses, scan, cungcau, wave, schools)
│     ├─ ai/          dịch vụ quét 5 phút + /api/ai
│     ├─ db/          Cloudflare D1: d1.ts (kết nối), schema.ts (bảng), store.ts (tài khoản, phiên, VIP…)
│     ├─ ib/          xác minh khách thuộc hệ thống KN (manual / API KN Portal), tự khóa định kỳ
│     └─ routes/      API: /api/data /api/orders /api/ai/note /webhook /login
│  ├─ data/           (DATA_DIR) web_password.txt, tv_webhook_token.txt, ai_push_key.txt, orders.json, ai_note.json
│  └─ scripts/        kiểm tra (test-engine.ts)
├─ cloudflare/d1-proxy/  Worker nhỏ nối server với D1 (wrangler.toml, schema.sql)
└─ web/               React + Vite + TypeScript
   └─ src/
      ├─ App.tsx      khung trang: tiêu đề, thanh phiên, 2 tab, chân trang
      ├─ api/         gọi API + kiểu dữ liệu
      ├─ hooks/       usePolling (lặp tuần tự), useStoredState (nhớ localStorage)
      ├─ lib/         định dạng số/giờ, tính phiên giao dịch
      ├─ components/  dùng chung: layout/ (Header, SessionBar), common/ (Segmented, Sparkline, Change)
      ├─ features/
      │  ├─ macro/    tab Vĩ mô: GoldCard, BiasCard + Assessment, DriverCard, EconCalendar, GoldNews
      │  ├─ ai/       tab AI: AiPage, LayerBar, chart/ (AiChart, overlay.ts vẽ canvas, series.ts lệnh/mô hình), panels/
      │  └─ orders/   Lệnh Live: OrdersPanel, OrderCard, orders.ts (lọc/thống kê)
      └─ styles/      global, macro, ai, orders
```

Luồng dữ liệu: **MT5 terminal → mt5-bridge (Python) → server (Node) → web (React)**.

## Chạy trên máy dev

Cần: Python 3 + `pip install -r mt5-bridge/requirements.txt`, Node.js ≥ 20, MT5 đang mở và đăng nhập TK GTC.

```bash
npm install
mt5-bridge\CHAY-BRIDGE.bat      # cửa sổ 1: cầu nối MT5 (8790) — tự bật lại nếu MT5 kẹt
npm run dev:server               # cửa sổ 2: server Node (8788)
npm run dev:web                  # cửa sổ 3: web dev có hot-reload (5173) — hoặc `npm run build -w web` rồi mở 8788
```

### Tài khoản thành viên (Cloudflare D1 + Google)

Dữ liệu tài khoản, phiên đăng nhập, VIP, quyền, cấu hình, bản sao Lệnh Live và bài AI lưu trên **Cloudflare D1** (SQL), server trên VPS gọi qua một Worker nhỏ (`cloudflare/d1-proxy`). Bảng được tạo tự động khi server khởi động. Hướng dẫn cài đặt từng bước: **`deploy/HUONG-DAN-D1-GOOGLE.md`**.

- Trang này chỉ dành cho khách đã mở tài khoản sàn dưới link KN. Khách đăng nhập/đăng ký bằng **Gmail** (Google Identity Services) → trạng thái *chờ duyệt* → admin tra email trên KN Portal (nút 🔎 Check link trong tin Telegram) → **Duyệt**. Khi có API KN Portal (`IB_CHECK_MODE=api`), khách "Đã có" ở bất kỳ sàn nào trong 5 sàn được tự duyệt, và khách rời hệ thống / ngừng giao dịch quá `IB_INACTIVE_DAYS` ngày bị tự khóa.
- Nhập hàng loạt khách đã xác minh (Quản trị → Nhập danh sách, hoặc `npm run import-users -w server -- file.csv`): tài khoản mở ngay, chưa có mật khẩu — khách đăng nhập bằng Google, hoặc nhắn admin qua Telegram để được cấp **mật khẩu tạm** (bắt đổi ở lần đăng nhập đầu).
- Đổi / đặt mật khẩu ở tab 👤 Tài khoản. Mật khẩu băm bằng scrypt (mật khẩu kiểu cũ của bản Python vẫn đăng nhập được và được băm lại).
- Trạng thái tài khoản: `pending` (chờ duyệt) · `active` · `locked` (bị khóa, có lý do, khách gửi lại thông tin được) · `banned`. Chỉ `active` **và còn hạn dùng** vào được dashboard.
- **Hạn dùng 1 tháng** (`access_kind` + `access_until`, lịch sử ở bảng `access_grants`): khách IB (`ib`) được admin duyệt / gia hạn miễn phí, khách ngoài admin cho dùng (`manual`), khách mua gói (`paid`, xác nhận thanh toán là tự cộng ngày), admin (`staff`, không hết hạn). Hết hạn → màn hình "Hết hạn" (xin gia hạn / mua gói). Gia hạn cộng nối tiếp. Quản trị → tab **Hạn dùng** (lọc sắp hết hạn / đã hết hạn / đang xin gia hạn, gia hạn hàng loạt) và tab **Gói** (sửa giá). Mua gói / thanh toán **đang tắt** (`PAYMENTS_ENABLED=1` để bật lại). Kế hoạch đầy đủ: `docs/KE-HOACH-ONLINE-PHAN-QUYEN.md`.
- Chưa cấu hình D1 → dashboard vẫn chạy chế độ dev. `GOLD_WEB_PASS` (mật khẩu chung) vẫn dùng được như cửa vào dự phòng.
- **Kết nối MT5 (tín hiệu từ kênh Telegram)**: EA MT5 bắn lệnh vào kênh Telegram → Quản trị → tab **Kết nối MT5**: nhập token bot (thêm bot làm quản trị viên kênh), chọn kênh, bật. Server đọc tin (dạng `XAUUSD SELL LIMIT / Entry vùng / SL / TP / #số`, kể cả tin có ảnh + chú thích), tạo lệnh ở Lệnh Live và theo dõi Entry/SL/TP bằng nến M1 của MT5 trên VPS. Token lưu ở `server/data/telegram_signal_bot_token.txt`. Kiểm tra: `cd server && npm run test:feed`.
- Khách ngoài (chưa mở TK sàn qua link KN) gửi form họ tên + SĐT/Zalo/Telegram + ghi chú → admin nhận tin Telegram, gọi điện rồi duyệt (tab Chờ duyệt, mặc định "Khách ngoài").
- Kiểm tra toàn bộ luồng không cần Cloudflare/Google: `cd server && npm run test:auth`.
- **Chạy thử offline bằng mắt** (Windows): bấm đúp `deploy\CHAY-THU-OFFLINE.bat` → mở http://localhost:8799/auth, đăng nhập bằng các tài khoản demo in ra trong cửa sổ. Dữ liệu giả lưu riêng ở `server\data-demo` (xoá thư mục này để làm lại), không gửi Telegram, không đụng dữ liệu thật (`OFFLINE=1`).

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | 8788 | cổng server Node |
| `HOST` | tự chọn | `0.0.0.0` = mở cho máy khác trong mạng LAN (không đặt: có `GOLD_WEB_PASS` → mở, không có → chỉ máy này) |
| `BRIDGE_URL` | http://127.0.0.1:8790 | địa chỉ mt5-bridge |
| `MT5_LOGIN` | 220216454 | bridge chỉ nhận terminal đăng nhập đúng TK này |
| `MT5_PATH` | tự dò | đường dẫn terminal64.exe nếu không tự dò được |
| `DATA_DIR` | server/data | thư mục file khóa + dữ liệu |
| `GOLD_WEB_PASS` | (file web_password.txt) | có mật khẩu → mở Internet + bắt đăng nhập + mở cổng webhook |
| `WEBHOOK_PORT` | 80 | cổng riêng nhận webhook TradingView (chỉ khi có mật khẩu + token; 0 = tắt) |
| `TELEGRAM_BOT_TOKEN` | (file telegram_bot_token.txt) | token bot Telegram từ @BotFather |
| `TELEGRAM_CHAT_ID` | — | nhóm/kênh nhận tín hiệu Lệnh Live, nhiều nơi cách nhau dấu phẩy |
| `TELEGRAM_ALERT_CHAT_ID` | = `TELEGRAM_CHAT_ID` | nơi nhận cảnh báo giá đã chạm |
| `TELEGRAM_SEND_TEST` | 0 | `1` = gửi cả lệnh test (có nhãn [TEST]) |
| `TELEGRAM_ADMIN_CHAT_ID` | — | nhóm admin nhận "khách chờ duyệt" / "đã tự khóa" (không dùng nhóm VIP) |
| `D1_MODE` | — | `worker` / `rest` / `local` — xem `deploy/HUONG-DAN-D1-GOOGLE.md` |
| `D1_WORKER_URL`, `D1_WORKER_SECRET` | — | địa chỉ + khóa Worker `cloudflare/d1-proxy` |
| `GOOGLE_CLIENT_ID` | — | OAuth Client ID (Web) cho nút Đăng nhập bằng Google |
| `ADMIN_EMAILS` | — | Gmail luôn là admin |
| `PUBLIC_URL` | — | địa chỉ web https (link trong tin Telegram) |
| `ADMIN_TELEGRAM_URL` | — | link Telegram khách bấm "Liên hệ admin" |
| `IB_REGISTER_URL` | — | link mở tài khoản sàn qua KN |
| `IB_CHECK_MODE` | manual | `manual` = admin duyệt tay · `api` = gọi API KN Portal |
| `IB_CHECK_API_URL`, `IB_CHECK_API_KEY` | — | API KN Portal (khi `api`) |
| `IB_INACTIVE_DAYS` / `IB_RECHECK_DAYS` | 60 / 7 | khóa khi ngừng GD quá N ngày / chu kỳ kiểm tra lại |
| `ACCESS_DAYS` | 30 | số ngày mỗi lần duyệt / gia hạn |
| `EXPIRY_WARN_DAYS` | 7 | còn ≤ N ngày thì nhắc |
| `MAX_DEVICES` | 2 | số thiết bị đăng nhập cùng lúc mỗi khách (admin không giới hạn) |
| `DAILY_DIGEST_HOUR` | 8 | giờ VN gửi tin tổng hợp hạn dùng cho admin (-1 = tắt) |
| `PAY_BANK_ID`, `PAY_BANK_ACCOUNT`, `PAY_BANK_OWNER` | — | tài khoản nhận tiền (mã QR VietQR cho khách mua gói) |
| `PAY_USDT_TRC20`, `PAY_USDT_BEP20` | — | ví USDT (tuỳ chọn) |

### Bot Telegram

Server tự gửi lên Telegram: lệnh mới (Entry/SL/TP), khớp Entry, đạt +50/+100 pip, TP, SL, hủy, và cảnh báo giá đã chạm.
Chỉ gửi tín hiệu TradingView, không gửi lệnh MT5 cá nhân. Cách bật:

1. Tạo bot với @BotFather, lấy token. Thêm bot vào nhóm/kênh VIP (kênh: cấp quyền admin để đăng tin).
2. Lấy chat id của nhóm (dạng `-100…`, ví dụ nhắn vào nhóm rồi mở `https://api.telegram.org/bot<token>/getUpdates`).
3. Điền `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` vào `.env`, khởi động lại server.
4. Kiểm tra: `cd server && npx tsx scripts/telegram-hello.ts` (gửi 1 tin thử). Kiểm tra bộ định dạng: `npx tsx scripts/test-telegram.ts`.

## API

| Đường dẫn | Ghi chú |
|---|---|
| `GET /api/data` | vĩ mô (giống bản Python) |
| `GET /api/orders` · `POST /api/orders/clear-test` | Lệnh Live + trạng thái MT5 |
| `POST /webhook?token=` | TradingView → lệnh mới (JSON hoặc chữ tự do) |
| `POST /api/ai/note` | header `X-AI-Key` — Claude đẩy bài phân tích |
| `GET /api/ai?tf=` | quét phân tích (mỗi 5 phút) — chỉ gửi nến của khung `tf` |
| `GET /api/ai/live?tf=` | 3 nến cuối + giá (chart chạy trực tiếp) |
| `GET /api/health` · `/api/candles?tf=` · `/api/tick` | MT5 qua bridge |
| `GET /api/auth/config` · `POST /api/auth/google` · `POST /api/auth/login` · `GET /api/auth/me` | đăng nhập Google / mật khẩu |
| `POST /api/auth/change-password` · `POST /api/auth/claim` | đổi mật khẩu · khách chờ duyệt gửi sàn + số TK |
| `POST /api/admin/users/approve` · `/reject` · `/temp-password` · `/recheck` · `POST /api/admin/import` · `GET /api/admin/logs` | quản trị (admin) |
| `GET /api/stats?days=&mt5=` | thống kê hiệu suất tín hiệu cho tab 📈 Hiệu suất (`days=0`: tất cả; `mt5=1`: gồm lệnh MT5) · kiểm tra: `npx tsx scripts/test-stats.ts` |

## Lộ trình chuyển đổi

1. ✅ Khung project + cầu nối MT5 + biểu đồ nến qua Node/React
2. ✅ Server: đăng nhập, webhook TradingView, Lệnh Live, dữ liệu vĩ mô, API giống bản cũ
   (kiểm tra bộ theo dõi lệnh: `cd server && npx tsx scripts/test-engine.ts`)
3. ✅ Bộ máy phân tích (server/src/engines): cấu trúc fractal, SMC/ICT/CRT, mô hình giá, Cung/Cầu,
   Cấu trúc sóng, mô hình trường phái, bài nhận định tự động — KHỚP HOÀN TOÀN bản Python trên cùng bộ nến
   (`py scripts/parity/py_dump.py` rồi `npx tsx scripts/parity/compare.ts` trong thư mục server)
4. ✅ Giao diện React đầy đủ: tab Vĩ mô, tab AI phân tích (lớp biểu đồ, Lệnh Live, khung phiên…)
   — giống bản cũ, cùng khoá localStorage (page, aitf, ailens, ailayers, loper, losrc, goldTf)
5. Triển khai VPS: thư mục `deploy/` — xem `deploy/HUONG-DAN-VPS.txt`. Đưa lên Internet có HTTPS + tên miền: `deploy\DUA-LEN-ONLINE.bat` (Cloudflare Tunnel)
   (CAI-DAT-VPS → chạy song song 8788 → CHUYEN-SANG-NODE nhận 8787 + 80; QUAY-LAI-PYTHON để lùi lại)
