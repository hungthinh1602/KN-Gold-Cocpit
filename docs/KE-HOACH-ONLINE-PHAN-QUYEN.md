# Kế hoạch: đưa Buồng Lái Vàng lên online + phân quyền theo IB / gói / hạn dùng

> Trạng thái: **anh Thịnh đã duyệt theo mặc định (16/12/2026)**. Đã làm phần code của giai đoạn 1–4 (xem mục 12). Việc còn lại là cài trên VPS.
> Ngày viết: 15/12/2026.

---

## 0. Tóm tắt 1 phút

- **Phần lớn nền móng đã có sẵn trong repo**: đăng nhập Google, lưu tài khoản trên Cloudflare D1, màn hình chờ duyệt, trang Quản trị (duyệt / khóa / nhập danh sách / thanh toán VIP / nhật ký), báo Telegram cho admin, xác minh khách KN (tay hoặc qua API KN Portal).
- **Cái còn thiếu chính** là **hạn dùng 1 tháng** và **phân loại khách** (khách IB / khách mua gói / khách ngoài được admin tặng). Hiện tài khoản `active` là vào được mãi mãi; `vip_expiry` có lưu nhưng **không chặn** truy cập.
- Kế hoạch: thêm 2 trường `access_kind` + `access_until`, chặn vào dashboard khi hết hạn, màn hình "Hết hạn" cho khách, tab **Hạn dùng** trong trang Quản trị để gia hạn hàng loạt, và nối thanh toán gói vào việc tự cộng hạn.
- Hosting: giữ **VPS Windows hiện tại** (bắt buộc vì MT5 chỉ chạy trên Windows) + **Cloudflare Tunnel** (HTTPS, tên miền, không mở cổng) + **Cloudflare D1** (dữ liệu). Chi phí thêm gần như chỉ là tên miền.
- 4 giai đoạn, mỗi giai đoạn là 1 PR nhỏ, chạy được ngay.

---

## 1. Hiện trạng (đọc từ repo)

| Thành phần | Đang có | Ghi chú |
|---|---|---|
| Luồng dữ liệu | MT5 → `mt5-bridge` (Python, 8790) → server Node (8787/8788) → web React | MT5 phải chạy trên Windows |
| Máy chạy | VPS Windows `36.50.134.246`, chạy bằng file `.bat` trong `deploy/` | Đang mở cổng 8787/8788/80 trực tiếp ra Internet, HTTP thường |
| Dữ liệu tài khoản | Cloudflare D1 qua Worker `cloudflare/d1-proxy` | Bảng `users`, `sessions`, `vip_payments`, `admin_log`… |
| Đăng nhập | Google Identity Services (kiểm tra chữ ký, `aud`, email đã xác minh) + mật khẩu (scrypt) + **mật khẩu chung** `GOLD_WEB_PASS` | Mật khẩu chung là "cửa sau" — cần siết lại khi online |
| Trạng thái tài khoản | `pending` / `active` / `locked` / `banned` | Chỉ `active` vào được dashboard |
| Xác minh khách KN | `IB_CHECK_MODE=manual` (admin bấm "Check link" trên KN Portal) hoặc `api` (tự gọi API KN Portal, tự khóa khi ngừng giao dịch) | Đã có sẵn, chỉ cần dùng |
| Thanh toán | Bảng `vip_payments`, gói `starter` 30 ngày 1.200.000đ, `pro` 90 ngày, `lifetime`; VietQR / USDT TRC20 / BEP20; admin bấm xác nhận | Giá đang viết cứng trong code; xác nhận chỉ đổi `vip_expiry` mà không chặn truy cập |
| Trang Quản trị | Tab: Chờ duyệt · Thành viên · Nhập danh sách · Thanh toán VIP · Nhật ký | Thiếu tab hạn dùng / gia hạn |

---

## 2. Quy tắc truy cập (theo yêu cầu của anh)

| Loại khách (`access_kind`) | Vào bằng cách nào | Được dùng | Hết 1 tháng thì |
|---|---|---|---|
| **`ib`** — đã mở TK sàn qua link IB của anh | Đăng nhập Google bằng **đúng Gmail đã đăng ký TK sàn** → hệ thống/ admin xác minh → mở | FULL chức năng | Admin **duyệt gia hạn** (bấm 1 nút, hoặc gia hạn hàng loạt những ai còn giao dịch) |
| **`manual`** — khách ngoài, liên hệ admin, admin cho dùng | Đăng nhập Google → chờ duyệt → khách bấm "Liên hệ admin" (Telegram) → admin duyệt dạng *Khách ngoài được tặng* | FULL chức năng | Admin quyết: gia hạn tiếp, hoặc để hết hạn → khách phải mua gói |
| **`paid`** — khách ngoài mua gói | Đăng nhập Google → chọn gói → chuyển khoản → admin xác nhận (sau này tự động) | FULL chức năng | **Phải mua gia hạn**; thanh toán được xác nhận thì tự cộng thêm ngày |
| **`staff`** — admin / nhân viên | `ADMIN_EMAILS` hoặc admin cấp | FULL + Quản trị | Không hết hạn |

Quy tắc chung:
- **Mọi tài khoản (trừ staff) có hạn 30 ngày** (đổi được bằng `ACCESS_DAYS`).
- Gia hạn luôn **cộng nối tiếp**: `hạn mới = max(hôm nay, hạn cũ) + 30 ngày` → khách gia hạn sớm không bị mất ngày.
- Vào được dashboard khi: `status = active` **và** (`staff` **hoặc** `access_until > bây giờ`).
- Hết hạn **không khóa tài khoản**, chỉ chuyển khách sang màn hình "Hết hạn" (dữ liệu, lịch sử giữ nguyên).
- Khách IB nhưng **ngừng giao dịch quá N ngày** (đã có `IB_INACTIVE_DAYS`) → không được gia hạn tự động; admin xem rồi quyết, hoặc chuyển sang mua gói.

---

## 3. Mô hình dữ liệu (thay đổi trên D1)

Giữ nguyên các bảng cũ, chỉ **thêm**, không xóa → không mất dữ liệu.

### 3.1. Thêm cột vào `users`

| Cột | Kiểu | Ý nghĩa |
|---|---|---|
| `access_kind` | TEXT, mặc định `''` | `ib` / `manual` / `paid` / `staff` |
| `access_until` | REAL (giây Unix), NULL | Hạn dùng; NULL với staff = không hết hạn; NULL với khách = chưa được cấp |
| `renew_requested_at` | REAL, NULL | Khách IB bấm "Xin gia hạn" lúc nào (để admin thấy ở đầu danh sách) |

Chuyển dữ liệu cũ (chạy 1 lần): khách `active` hiện tại → `access_kind='ib'`, `access_until = hôm nay + 30 ngày` (cho mọi người 1 tháng đầu, không ai bị đá ra đột ngột). Khách có `vip_expiry` còn hạn → `paid`, `access_until = vip_expiry`. Admin → `staff`.

### 3.2. Bảng mới `access_grants` — lịch sử cấp/gia hạn

```sql
CREATE TABLE access_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE,
  kind TEXT NOT NULL,          -- ib | manual | paid
  days INTEGER NOT NULL,
  from_ts REAL NOT NULL,       -- hạn trước khi cộng
  until_ts REAL NOT NULL,      -- hạn sau khi cộng
  source TEXT NOT NULL,        -- admin:<email> | payment:<payment_id> | auto:api | migrate
  note TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL
);
CREATE INDEX access_grants_user ON access_grants(username);
```

Mỗi lần duyệt / gia hạn / xác nhận thanh toán đều ghi 1 dòng → tra lại được "ai gia hạn cho ai, khi nào, vì sao".

### 3.3. Bảng mới `plans` — gói giá do admin sửa (thay cho giá viết cứng)

```sql
CREATE TABLE plans (
  code TEXT PRIMARY KEY,       -- m1 | m3 | m6 ...
  name TEXT NOT NULL,          -- "Buồng Lái 1 tháng"
  days INTEGER NOT NULL,
  price_vnd INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at REAL
);
```

`vip_payments` giữ nguyên; khi admin bấm **Xác nhận** → gọi chung hàm `grantAccess(user, 'paid', plan.days, 'payment:<id>')`.

---

## 4. Các luồng

### 4.1. Khách IB (đăng ký qua link của anh)

```
Khách bấm "Đăng nhập bằng Google" (đúng Gmail đã mở TK sàn)
  → Tạo tài khoản pending
  → IB_CHECK_MODE=api : gọi API KN Portal → có trong hệ thống KN + còn giao dịch → tự mở, cấp 30 ngày (kind=ib)
    IB_CHECK_MODE=manual: báo Telegram admin (nút 🔎 Check link) → admin bấm "Duyệt · Khách IB" → cấp 30 ngày
  → Khách vào FULL chức năng
Còn 7 / 3 / 1 ngày: banner nhắc trong web; admin nhận tin tổng hợp hằng ngày
Hết hạn: khách thấy màn hình "Hết hạn" + nút "Xin gia hạn (khách IB)" → admin nhận tin Telegram
  → admin bấm "Gia hạn 30 ngày" (hoặc api mode: tự gia hạn nếu vẫn còn giao dịch)
```

**Điểm khó: làm sao biết chắc khách đăng ký qua link IB của anh?** Xem mục 8, câu hỏi Q1. Mặc định đề xuất: dùng cái đang có (admin tra Gmail trên KN Portal → duyệt tay), kèm nhập danh sách CSV khách IB định kỳ (tab Nhập danh sách đã có) để duyệt hàng loạt. Khi KN Portal có API thì bật `IB_CHECK_MODE=api` để tự động hoàn toàn.

### 4.2. Khách ngoài

```
Khách đăng nhập Google → màn hình chờ duyệt có 2 lựa chọn:
  (a) "Tôi đã mở TK sàn qua KN" → khai sàn + số TK → đi luồng 4.1
  (b) "Tôi là khách ngoài":
       – "Liên hệ admin" (mở Telegram admin)  → admin duyệt dạng Khách ngoài (manual, 30 ngày)
       – "Mua gói" → chọn gói → hiện mã QR chuyển khoản kèm nội dung chuyển khoản riêng (VD: KN123456)
                   → admin xác nhận → tự cộng 30 ngày (paid) → khách vào ngay
```

### 4.3. Gia hạn khách mua gói

Hết hạn → màn hình "Hết hạn" chỉ có nút **Gia hạn** (chọn gói → thanh toán). Không có nút xin admin. Admin vẫn có thể tặng ngày bằng tay nếu muốn.

### 4.4. Chặn khi hết hạn (kỹ thuật)

- `db.session()` lấy thêm `access_kind`, `access_until` → `sessionUsable()` kiểm tra hạn. Bộ nhớ đệm phiên hiện là vài giây nên hết hạn có hiệu lực gần như ngay.
- API trả `403 { error: "Tài khoản đã hết hạn", expired: true, kind }`; trang web chuyển về `/auth` để hiện màn hình "Hết hạn".
- Cửa sau `GOLD_WEB_PASS` không bị ảnh hưởng (chỉ admin biết) — xem mục 6.

---

## 5. Dashboard admin (mở rộng trang Quản trị đang có)

**Thẻ số liệu đầu trang:** Đang dùng · Sắp hết hạn (≤7 ngày) · Đã hết hạn · Chờ duyệt · Chờ xác nhận thanh toán · Doanh thu tháng này.

**Tab mới / sửa:**

| Tab | Việc làm được |
|---|---|
| Chờ duyệt (sửa) | Nút duyệt tách 2 loại: **Duyệt · Khách IB** và **Duyệt · Khách ngoài**; chọn số ngày (mặc định 30) |
| **Hạn dùng** (mới) | Lọc: loại khách (IB / ngoài / mua gói), sắp hết hạn, đã hết hạn, đang xin gia hạn. Chọn nhiều → **Gia hạn 30 ngày** / Để hết hạn. Khách IB hiện thêm "giao dịch lần cuối" (khi có API) để biết nên gia hạn không |
| Thành viên (sửa) | Thêm cột Loại, Hạn dùng, Số thiết bị; trong hồ sơ: lịch sử gia hạn (`access_grants`), nút đăng xuất mọi thiết bị, đổi loại khách |
| Thanh toán (sửa) | Xác nhận → tự cộng hạn; hiện nội dung chuyển khoản để đối chiếu sao kê |
| **Gói & cài đặt** (mới) | Sửa tên / giá / số ngày gói; link IB, link Telegram admin, thông tin ngân hàng, số ngày dùng mặc định |
| Nhật ký (có sẵn) | Ghi thêm các thao tác gia hạn |

**Thông báo Telegram cho admin (đã có bot):** khách chờ duyệt (có sẵn), khách xin gia hạn, thanh toán mới, và **1 tin tổng hợp 8h sáng**: hôm nay ai hết hạn, 7 ngày tới ai hết hạn.

---

## 6. Bảo mật

Ưu tiên theo mức rủi ro:

1. **Bỏ việc mở cổng trực tiếp**: dùng Cloudflare Tunnel → VPS không cần mở 80/8787/8788 ra Internet (đóng tường lửa Windows). Mọi truy cập đi qua HTTPS của Cloudflare; IP VPS bị ẩn.
2. **HTTPS bắt buộc** → cookie đã tự bật `Secure` khi `PUBLIC_URL` là `https://` (có sẵn). Thêm `trust proxy` để lấy đúng IP khách sau Cloudflare.
3. **Mật khẩu chung `GOLD_WEB_PASS`**: hoặc tắt hẳn trên bản online, hoặc chỉ cho dùng ở đường dẫn riêng được bảo vệ bằng **Cloudflare Access** (chỉ Gmail admin). Đề xuất: tắt, admin dùng Google như mọi người.
4. **Chống dò / spam**: giới hạn tần suất cho `/api/auth/*` và `/api/vip/*` (Cloudflare Rate Limiting rule miễn phí + giới hạn trong Express).
5. **Chống chia sẻ tài khoản**: tối đa 2 thiết bị (`MAX_DEVICES`); đăng nhập thiết bị thứ 3 thì thiết bị cũ nhất bị đăng xuất. Ghi IP/thiết bị vào phiên.
6. **Header bảo mật**: `helmet` (CSP cho phép Google Sign-In, chặn nhúng iframe, HSTS).
7. **Bảo vệ API quản trị**: đã kiểm tra role `admin` ở server; thêm ghi nhật ký mọi thao tác (đã có `admin_log`) và tùy chọn Cloudflare Access cho `/api/admin/*`.
8. **Bí mật**: `.env` không lên Git (đã có `.gitignore`); đổi mới `D1_WORKER_SECRET`, `TV_WEBHOOK_TOKEN`, `AI_PUSH_KEY` trước khi mở công khai; Worker D1 chỉ nhận request có khóa bí mật.
9. **VPS Windows**: mật khẩu RDP mạnh, đổi cổng RDP hoặc chỉ cho IP nhà anh (hoặc RDP qua Cloudflare Tunnel), bật Windows Update, Defender.
10. **Sao lưu**: D1 có Time Travel (khôi phục về thời điểm bất kỳ trong 30 ngày); thêm xuất bản sao hằng tuần (`wrangler d1 export`) lưu về máy anh.
11. **Webhook TradingView**: đi qua tunnel bằng HTTPS, giữ token trong URL như hiện tại.

---

## 7. Hosting, cấu hình, chi phí

### 7.1. Kiến trúc đề xuất

```
Khách (trình duyệt) ──HTTPS──> Cloudflare (tên miền, WAF, rate limit)
                                   │ Cloudflare Tunnel (không mở cổng)
                                   ▼
                        VPS Windows 36.50.134.246
                        ├─ MT5 GTC (đăng nhập sẵn)
                        ├─ mt5-bridge  127.0.0.1:8790  (chỉ máy này)
                        └─ server Node 127.0.0.1:8787  (web + API + webhook)
                                   │ HTTPS + khóa bí mật
                                   ▼
                        Cloudflare Worker d1-proxy → D1 (tài khoản, phiên, thanh toán, hạn dùng)
```

Vì sao không chuyển hẳn lên cloud khác: MT5 + thư viện MetaTrader5 chỉ chạy trên Windows; VPS đã có và đang chạy. Tách phần web sang chỗ khác chỉ đáng làm khi lượng khách lớn (xem Rủi ro).

Thêm: chạy `cloudflared` và server Node **dạng dịch vụ Windows** (NSSM hoặc pm2) để tự khởi động lại khi VPS khởi động lại, thay cho cửa sổ `.bat` thu nhỏ.

### 7.2. Biến môi trường mới

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `ACCESS_DAYS` | 30 | Số ngày mỗi lần cấp / gia hạn |
| `EXPIRY_WARN_DAYS` | 7 | Bắt đầu nhắc sắp hết hạn |
| `MAX_DEVICES` | 2 | Số thiết bị đăng nhập cùng lúc |
| `HOST` | 127.0.0.1 | Bản online chỉ nghe nội bộ, tunnel lo phần ra ngoài |
| `TRUST_PROXY` | 1 | Đứng sau Cloudflare |
| `GOLD_WEB_PASS` | (trống) | Tắt mật khẩu chung trên bản online |
| `PAY_BANK_NAME`, `PAY_BANK_ACCOUNT`, `PAY_BANK_OWNER` | — | Thông tin hiện trên mã VietQR |
| `PAY_USDT_TRC20`, `PAY_USDT_BEP20` | — | Ví nhận USDT (nếu dùng) |
| `DAILY_DIGEST_HOUR` | 8 | Giờ gửi tin tổng hợp hạn dùng cho admin (giờ VN) |

Các biến đã có vẫn dùng: `PUBLIC_URL`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `D1_*`, `IB_*`, `TELEGRAM_*`, `ADMIN_TELEGRAM_URL`, `IB_REGISTER_URL`.

### 7.3. Chi phí ước tính / tháng

| Khoản | Chi phí | Ghi chú |
|---|---|---|
| VPS Windows | Đang trả | Không đổi |
| Tên miền (.com) | ~300–400 nghìn đ / **năm** | Nếu chưa có `kncoffeetrading.com` |
| Cloudflare (DNS, Tunnel, WAF cơ bản, Access ≤50 người) | 0đ | Gói Free |
| Cloudflare D1 + Worker | 0đ | Gói Free đủ cho vài nghìn khách; vượt thì gói Workers Paid khoảng 5 USD/tháng |
| Google Sign-In | 0đ | |
| Tự động đối soát ngân hàng (giai đoạn 4, tùy chọn) | ~0–200 nghìn đ | Dịch vụ webhook ngân hàng kiểu SePay / Casso, tùy gói |

---

## 8. Điểm chưa rõ — anh xác nhận giúp (có đề xuất mặc định)

| # | Câu hỏi | Đề xuất mặc định nếu anh không đổi |
|---|---|---|
| Q1 | Xác minh "đăng ký qua link IB" bằng gì? KN Portal có API tra theo email không, hay chỉ tra tay / xuất danh sách? | Giai đoạn đầu: **duyệt tay** bằng nút 🔎 Check link (đã có) + **nhập CSV** danh sách khách IB định kỳ. Có API thì bật `IB_CHECK_MODE=api` |
| Q2 | Khách đăng ký sàn bằng email khác Gmail? | Cho khách khai **sàn + số TK** (đã có ô này), admin đối chiếu theo số TK |
| Q3 | Khách IB hết tháng: gia hạn **tay từng người**, hay **tự động** nếu còn giao dịch? | Tay (bấm hàng loạt trong tab Hạn dùng). Có API thì tự gia hạn cho người còn giao dịch trong 30 ngày qua |
| Q4 | Giá gói cho khách ngoài? Code đang có 1.200.000đ/1 tháng, 2.880.000đ/3 tháng, 9.990.000đ trọn đời | Giữ 1 tháng + 3 tháng; **bỏ gói trọn đời** vì trái quy tắc "mọi tài khoản 1 tháng". Admin sửa được ở tab Gói |
| Q5 | Thanh toán: chuyển khoản VietQR tay, USDT, hay cổng thanh toán tự động? | VietQR + admin xác nhận tay (đã có); giai đoạn 4 thêm đối soát tự động |
| Q6 | Khách ngoài được admin tặng: tối đa bao lâu, có giới hạn số lần? | 30 ngày / lần, admin tự quyết lần sau |
| Q7 | Khách IB và khách mua gói có thấy **khác nhau** chức năng gì không? | Không — đều FULL như anh yêu cầu. Nếu sau này muốn chia gói thì dùng bảng `permissions` đã có |
| Q8 | Tên miền dùng là gì? (`app.kncoffeetrading.com`?) | `app.kncoffeetrading.com` như trong tài liệu D1 |
| Q9 | "Cá nhân hóa" anh muốn gì thêm? (logo, tên thương hiệu, màu, trang giới thiệu, link IB riêng từng nhân viên?) | Đưa tên, logo, link IB, link Telegram, thông tin ngân hàng vào tab **Gói & cài đặt** để anh tự sửa, không cần sửa code |
| Q10 | Số thiết bị đăng nhập cùng lúc | 2 (điện thoại + máy tính) |

---

## 9. Các bước triển khai theo giai đoạn

Mỗi giai đoạn là 1 PR riêng, có test (`npm run test:auth` mở rộng), chạy thử bằng D1 local trước khi lên VPS.

**Giai đoạn 1 — Đưa lên online an toàn (hạ tầng, gần như không sửa code) · ~1 ngày**
1. Tên miền vào Cloudflare; tạo Tunnel `app.<tên miền>` → `http://localhost:8787`.
2. Tạo D1 + Worker theo `deploy/HUONG-DAN-D1-GOOGLE.md`; tạo Google OAuth Client với origin HTTPS.
3. Điền `.env` (PUBLIC_URL, GOOGLE_CLIENT_ID, ADMIN_EMAILS, D1_*, TELEGRAM_ADMIN_CHAT_ID), `HOST=127.0.0.1`, tắt `GOLD_WEB_PASS`.
4. Đóng cổng 80/8787/8788 trên tường lửa Windows; đổi webhook TradingView sang `https://…/webhook?token=…`.
5. Chạy server + cloudflared thành dịch vụ Windows; viết script `deploy/` tương ứng.
6. Code nhỏ: `trust proxy`, `helmet`, rate limit đăng nhập.

**Giai đoạn 2 — Hạn dùng + phân loại khách (lõi) · ~2–3 ngày**
1. Thêm cột `access_kind`, `access_until`, `renew_requested_at`, `max_devices`; bảng `access_grants`; script chuyển dữ liệu cũ.
2. Hàm chung `grantAccess()`; chặn truy cập khi hết hạn; API `403 expired`.
3. Màn hình khách: đếm ngày còn lại, banner nhắc, màn hình "Hết hạn" (IB: xin gia hạn · mua gói: gia hạn).
4. Màn hình chờ duyệt: chọn "khách IB" / "khách ngoài".
5. Test tự động cho: cấp mới, gia hạn nối tiếp, hết hạn bị chặn, staff không hết hạn.

**Giai đoạn 3 — Dashboard admin + thông báo · ~2 ngày**
1. Thẻ số liệu, tab Hạn dùng (lọc, gia hạn hàng loạt), sửa tab Chờ duyệt / Thành viên.
2. Tin Telegram: khách xin gia hạn, thanh toán mới, tin tổng hợp 8h sáng.
3. Giới hạn số thiết bị + nút đăng xuất mọi thiết bị.

**Giai đoạn 4 — Gói & thanh toán · ~2 ngày (+ tùy chọn tự động)**
1. Bảng `plans` + tab Gói & cài đặt; bỏ giá viết cứng.
2. Trang mua gói: VietQR có số tiền + nội dung chuyển khoản riêng; xác nhận → tự cộng hạn.
3. (Tùy chọn) Webhook ngân hàng tự đối soát → tự xác nhận.
4. (Khi có) Bật `IB_CHECK_MODE=api` để tự duyệt / tự gia hạn khách IB.

---

## 10. Rủi ro và cách xử lý

| Rủi ro | Ảnh hưởng | Cách xử lý |
|---|---|---|
| VPS / MT5 sập → web mất dữ liệu giá | Khách thấy lỗi | Bridge đã tự khởi động lại MT5; chạy dạng dịch vụ; Telegram báo admin khi `/api/health` lỗi quá 5 phút |
| Xác minh IB sai (khách ngoài khai bừa số TK) | Mất doanh thu | Không bao giờ tự mở chỉ dựa trên lời khai; manual hoặc API mới mở |
| Khách chia sẻ tài khoản | Mất doanh thu | Giới hạn 2 thiết bị, nhật ký IP |
| Cloudflare D1 lỗi / chậm | Không đăng nhập được | Server đã báo 503 rõ ràng; khách đang có phiên vẫn dùng nhờ bộ nhớ đệm ngắn; sao lưu hằng tuần |
| Chuyển dữ liệu cũ làm khách bị chặn đột ngột | Khách phàn nàn | Ai đang active được tặng 30 ngày đầu + thông báo trước |
| Lượng khách tăng mạnh (hàng nghìn người cùng lúc) | VPS quá tải | Bật cache Cloudflare cho file tĩnh; nếu cần, tách server web sang máy riêng, VPS chỉ giữ MT5 + bridge |
| Mất `.env` / lộ khóa | Mất quyền / bị chiếm | Lưu bản sao `.env` mã hóa ngoài VPS; đổi khóa ngay nếu nghi lộ |
| Quy định pháp lý về bán tín hiệu / thu tiền | Rủi ro kinh doanh | Anh tự kiểm tra với sàn và quy định hiện hành; web ghi rõ "thông tin tham khảo, không phải lời khuyên đầu tư" |

---

## 11. Việc anh cần làm để bắt đầu

1. Trả lời các câu ở mục 8 (hoặc nói "theo mặc định").
2. Xác nhận tên miền và có quyền vào Cloudflare + Google Cloud Console.
3. Duyệt PR tài liệu này → em bắt đầu Giai đoạn 1 và 2.

---

## 12. Đã làm (16/12/2026)

| Hạng mục | Trạng thái |
|---|---|
| Cột `access_kind`, `access_until`, `renew_requested_at`; bảng `access_grants`, `plans`; tự thêm cột cho DB cũ, khách đang dùng được tặng 30 ngày, admin → staff | ✅ |
| Chặn dashboard khi hết hạn; màn hình "Hết hạn" (xin gia hạn / mua gói); khách chờ duyệt chọn "khách ngoài" → nhắn admin hoặc mua gói | ✅ |
| Duyệt theo loại (khách IB / khách ngoài, chọn số ngày); tab **Hạn dùng** (lọc, gia hạn hàng loạt, đổi loại, cho hết hạn, lịch sử, đăng xuất thiết bị); tab **Gói** (sửa giá) | ✅ |
| Xác nhận thanh toán → tự cộng hạn; mã QR VietQR theo số tiền + nội dung (ảnh QR lấy từ img.vietqr.io) | ✅ |
| Chế độ API KN Portal: tự cấp / tự gia hạn khách IB còn giao dịch; khách mua gói / khách ngoài không bị kiểm tra IB | ✅ |
| Tin Telegram: khách xin gia hạn, yêu cầu thanh toán, tổng hợp hạn dùng 8h sáng | ✅ |
| Tối đa 2 thiết bị, header bảo mật, giới hạn tần suất đăng nhập / tạo yêu cầu | ✅ |
| `deploy\DUA-LEN-ONLINE.bat`: Cloudflare Tunnel, `.env`, tắt mật khẩu chung, đóng cổng | ✅ (chưa chạy trên VPS) |
| Kiểm tra: `cd server && npm run test:auth` (thêm hơn 40 kiểm tra cho hạn dùng, mua gói, thiết bị, chuyển dữ liệu) | ✅ đạt hết |
| Đối soát ngân hàng tự động (webhook SePay / Casso) | Chưa làm, tùy chọn |
