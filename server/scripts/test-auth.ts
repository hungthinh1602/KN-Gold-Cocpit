/**
 * Kiểm tra toàn bộ luồng tài khoản trên SQLite cục bộ (D1_MODE=local, cùng cú pháp D1) — không cần Cloudflare/Google thật.
 * Giả lập: khóa Google (tự ký token), Telegram, API KN Portal.
 * Chạy: npm run test:auth -w server
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, createSign, createHash } from "node:crypto";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kn-auth-"));
Object.assign(process.env, {
  DATA_DIR: tmp, D1_MODE: "local", D1_LOCAL_FILE: path.join(tmp, "test.sqlite"),
  GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", ADMIN_EMAILS: "boss@gmail.com",
  TELEGRAM_BOT_TOKEN: "123:abc", TELEGRAM_ADMIN_CHAT_ID: "-1001", TELEGRAM_CHAT_ID: "-1002",
  ADMIN_TELEGRAM_URL: "https://t.me/kn_admin", PUBLIC_URL: "https://app.kncoffeetrading.com",
  IB_CHECK_MODE: "manual", PAYMENTS_ENABLED: "1", IB_CHECK_API_URL: "https://portal.test/api/check", IB_CHECK_API_KEY: "k", IB_INACTIVE_DAYS: "60",
  GOLD_WEB_PASS: "", MONGODB_URI: "",
});

// ── giả lập mạng ──
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const telegram: { chat_id: string; text: string; reply_markup?: { inline_keyboard: { text: string; url: string }[][] } }[] = [];
const ibAnswers = new Map<string, unknown>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://www.googleapis.com/oauth2/v3/certs")) return new Response(JSON.stringify({ keys: [jwk] }), { headers: { "cache-control": "max-age=3600" } });
  if (url.startsWith("https://api.telegram.org/")) { telegram.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ ok: true })); }
  if (url === "https://portal.test/api/check") {
    const body = JSON.parse(String(init?.body));
    const a = ibAnswers.get(body.email);
    if (a === "down") return new Response("oops", { status: 500 });
    return new Response(JSON.stringify(a ?? { found: false, brokers: [{ broker: "GTC", status: "not_in_kn" }] }));
  }
  return realFetch(input as string, init);
}) as typeof fetch;

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
let subSeq = 0;
function googleToken(email: string, opts: { aud?: string; name?: string; sub?: string; exp?: number } = {}) {
  const header = b64u(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const payload = b64u(JSON.stringify({ iss: "https://accounts.google.com", aud: opts.aud ?? process.env.GOOGLE_CLIENT_ID, sub: opts.sub ?? `g-${email}-${++subSeq}`,
    email, email_verified: true, name: opts.name ?? email.split("@")[0], picture: "", exp: opts.exp ?? Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) }));
  const sig = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(privateKey);
  return `${header}.${payload}.${b64u(sig)}`;
}

// ── dựng app giống index.ts ──
const express = (await import("express")).default;
const { accountRouter } = await import("../src/routes/accounts.js");
const { requireAuth } = await import("../src/auth/auth.js");
const { db } = await import("../src/db/store.js");
const { d1 } = await import("../src/db/d1.js");
const { recheckOnce } = await import("../src/ib/flow.js");
const { parseIbResponse, verdict } = await import("../src/ib/verifier.js");

const app = express();
app.use(express.json());
app.use(accountRouter);
app.use(requireAuth);
app.get("/api/secret", (_req, res) => { res.json({ ok: true }); });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
await db.connect();

class Client {
  cookie = "";
  async call(method: string, p: string, body?: unknown) {
    const r = await realFetch(base + p, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get("set-cookie");
    if (set) { const m = /kn_session=([^;]*)/.exec(set); if (m) this.cookie = m[1] ? `kn_session=${m[1]}` : ""; }
    const d = await r.json().catch(() => ({})) as Record<string, any>;
    return { status: r.status, d };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b: unknown = {}) => this.call("POST", p, b);
}

let fail = 0;
const check = (name: string, ok: boolean, info: unknown = "") => { if (!ok) fail++; console.log(`${ok ? "✅" : "❌"} ${name}${info !== "" ? " — " + (typeof info === "string" ? info : JSON.stringify(info)) : ""}`); };
const tgSince = (n: number) => telegram.slice(n);
const sleepTick = () => new Promise((r) => setTimeout(r, 30));
/** Đợi tới khi có thêm `count` tin Telegram kể từ mốc n (hàng gửi cách nhau ~1,1 giây), tối đa 15 giây. */
/** Đợi tới khi có tin chứa `needle` kể từ mốc n (hàng gửi có thể còn tin cũ phía trước), tối đa 20 giây. */
async function waitTgText(n: number, needle: string) { for (let i = 0; i < 400 && !tgSince(n).some((m) => m.text.includes(needle)); i++) await new Promise((r) => setTimeout(r, 50)); }
async function waitTg(n: number, count = 1) { for (let i = 0; i < 300 && telegram.length - n < count; i++) await new Promise((r) => setTimeout(r, 50)); }

// 1. Admin qua ADMIN_EMAILS
const boss = new Client();
let r = await boss.post("/api/auth/google", { credential: googleToken("boss@gmail.com", { name: "Sếp" }) });
check("admin đăng nhập Google → active admin", r.d.ok && r.d.user.role === "admin" && r.d.user.status === "active", r.d.user);
check("admin vào được dashboard", (await boss.get("/api/secret")).status === 200);

// 2. Khách mới (manual) → chờ duyệt + báo admin
let n = telegram.length;
const k1 = new Client();
r = await k1.post("/api/auth/google", { credential: googleToken("khach1@gmail.com", { name: "Khách Một" }) });
await sleepTick();
check("khách mới → pending", r.d.ok && r.d.user.status === "pending", r.d.user?.status);
const msg = tgSince(n)[0];
check("Telegram báo admin (đúng nhóm admin, không vào nhóm VIP)", msg?.chat_id === "-1001" && telegram.every((m) => m.chat_id !== "-1002"), msg?.chat_id);
const buttons = msg?.reply_markup?.inline_keyboard[0] ?? [];
check("tin có nút Check link đúng email", buttons.some((b) => b.url === "https://kncoffeetrading.com/check?tim=khach1%40gmail.com#kq"), buttons);
check("tin có nút mở trang duyệt", buttons.some((b) => b.url === "https://app.kncoffeetrading.com/?page=admin"));
r = await k1.get("/api/secret");
check("khách pending bị chặn dashboard (403)", r.status === 403 && r.d.status === "pending", r);
check("khách pending xem được /api/auth/me", (await k1.get("/api/auth/me")).d.user?.status === "pending");

// 3. Khách gửi thông tin TK sàn
r = await k1.post("/api/auth/claim", { broker: "HFM", account: "" });
check("HFM không có số TK → báo lỗi", r.status === 400, r.d.error);
n = telegram.length;
r = await k1.post("/api/auth/claim", { broker: "Vantage", account: "36001234", note: "đăng ký sàn bằng mail khác" });
await waitTg(n);
check("gửi thông tin TK sàn → vẫn pending, admin được báo lại", r.d.ok && r.d.user.claim_account === "36001234" && tgSince(n).length === 1, tgSince(n).length);
r = await k1.post("/api/auth/claim", { broker: "Vantage", account: "36001234" });
check("gửi lại ngay → bị chặn 1 phút", r.status === 429);

// 4. Admin duyệt
r = await boss.get("/api/users?status=pending");
check("admin thấy khách trong danh sách chờ (kèm check_link)", r.d.users?.length === 1 && r.d.users[0].email === "khach1@gmail.com" && r.d.users[0].check_link.includes("khach1"), r.d.total);
r = await k1.post("/api/admin/users/approve", { username: "khach1" });
check("khách không gọi được API admin", r.status === 403);
r = await boss.post("/api/admin/users/approve", { username: r.status ? "khach1" : "", ib_broker: "Vantage", ib_account: "36001234" });
check("admin duyệt", r.d.ok);
check("khách vào được dashboard ngay sau khi duyệt (không đợi cache)", (await k1.get("/api/secret")).status === 200);

// 5. Nhập danh sách
r = await boss.post("/api/admin/import", { rows: [
  { email: "Import1@Gmail.com", full_name: "Nhập Một", broker: "Exness", account: "777" },
  { email: "import1@gmail.com", full_name: "trùng" },
  { email: "khong-phai-email" },
  { email: "import2@gmail.com" },
  { email: "khach1@gmail.com", phone: "0900000000" },
] });
check("import: thêm 2, cập nhật 1, bỏ 2", r.d.added === 2 && r.d.updated === 1 && r.d.skipped === 2, r.d);
const imp = await db.findByEmail("import1@gmail.com");
check("import: email chuẩn hoá chữ thường, active, chưa có mật khẩu", imp?.status === "active" && imp.password_hash === null && imp.ib_broker === "Exness", imp?.status);
check("import: khách cũ được bổ sung SĐT", (await db.findByEmail("khach1@gmail.com"))?.phone === "0900000000");
const i1 = new Client();
r = await i1.post("/api/auth/google", { credential: googleToken("import1@gmail.com") });
check("khách import đăng nhập Google → vào thẳng", r.d.user?.status === "active" && r.d.user.google_linked === true, r.d.user);
check("…và vào được dashboard", (await i1.get("/api/secret")).status === 200);

// 6. Khách import đăng nhập bằng mật khẩu khi chưa có
const i2 = new Client();
r = await i2.post("/api/auth/login", { login: "import2@gmail.com", password: "gì-đó" });
check("chưa có mật khẩu → mã no_password + link Telegram admin", r.status === 403 && r.d.code === "no_password" && r.d.admin_telegram_url === "https://t.me/kn_admin", r.d);

// 7. Mật khẩu tạm → bắt đổi
r = await boss.post("/api/admin/users/temp-password", { username: (await db.findByEmail("import2@gmail.com"))!.username });
const temp = r.d.password as string;
check("admin cấp mật khẩu tạm", typeof temp === "string" && temp.length === 10 && r.d.login === "import2@gmail.com");
r = await i2.post("/api/auth/login", { login: "IMPORT2@gmail.com", password: temp });
check("đăng nhập bằng mật khẩu tạm (email không phân biệt hoa thường)", r.d.ok && r.d.user.must_change_password === true, r.d);
r = await i2.get("/api/secret");
check("chưa đổi mật khẩu → chặn dashboard", r.status === 403 && r.d.must_change_password === true);
r = await i2.post("/api/auth/change-password", { new_password: "ngan" });
check("mật khẩu mới quá ngắn → lỗi", r.status === 400);
r = await i2.post("/api/auth/change-password", { new_password: "MatKhauMoi#2026" });
check("đổi mật khẩu (không cần nhập mật khẩu tạm lần nữa)", r.d.ok, r.d);
check("đổi xong vào được dashboard", (await i2.get("/api/secret")).status === 200);
check("mật khẩu tạm hết hiệu lực", (await new Client().post("/api/auth/login", { login: "import2@gmail.com", password: temp })).status === 401);
r = await i2.post("/api/auth/change-password", { current_password: "sai-roi", new_password: "KhacNua#2026" });
check("đổi lần sau phải đúng mật khẩu hiện tại", r.status === 400);
const other = new Client();
await other.post("/api/auth/login", { login: "import2@gmail.com", password: "MatKhauMoi#2026" });
r = await i2.post("/api/auth/change-password", { current_password: "MatKhauMoi#2026", new_password: "KhacNua#2026" });
check("đổi mật khẩu → thiết bị khác bị đăng xuất, thiết bị này vẫn giữ", r.d.ok && (await other.get("/api/secret")).status === 401 && (await i2.get("/api/secret")).status === 200);

// 8. Người dùng Google đặt mật khẩu lần đầu
r = await k1.post("/api/auth/change-password", { new_password: "GoogleUser#1" });
check("tài khoản chỉ có Google đặt mật khẩu lần đầu", r.d.ok, r.d);
check("…rồi đăng nhập được bằng mật khẩu", (await new Client().post("/api/auth/login", { login: "khach1@gmail.com", password: "GoogleUser#1" })).d.ok === true);

// 9. Chế độ API
process.env.IB_CHECK_MODE = "api";
const today = new Date().toISOString().slice(0, 10);
const old = new Date(Date.now() - 100 * 86400_000).toISOString().slice(0, 10);
ibAnswers.set("vip@gmail.com", { found: true, brokers: [{ broker: "GTC", status: "not_in_kn" }, { broker: "Vantage", status: "in_kn", staff: "Vượng", last_trade: today, accounts: [{ login: "36733698", rebate_link: "1" }] }] });
ibAnswers.set("ngung@gmail.com", { brokers: [{ broker: "Exness", status: "in_kn", last_trade: old }] });
const v = new Client();
r = await v.post("/api/auth/google", { credential: googleToken("vip@gmail.com") });
check("API: 'Đã có' ở 1 sàn → tự duyệt", r.d.user?.status === "active" && r.d.user.ib_broker === "Vantage" && r.d.user.ib_account === "36733698", r.d.user);
n = telegram.length;
r = await new Client().post("/api/auth/google", { credential: googleToken("la@gmail.com") });
await waitTg(n);
check("API: không thuộc KN → pending + báo admin", r.d.user?.status === "pending" && tgSince(n).length === 1);
r = await new Client().post("/api/auth/google", { credential: googleToken("ngung@gmail.com") });
check("API: có TK nhưng ngừng GD > 60 ngày → chưa mở", r.d.user?.status === "pending");
ibAnswers.set("loi@gmail.com", "down");
r = await new Client().post("/api/auth/google", { credential: googleToken("loi@gmail.com") });
check("API lỗi → vẫn tạo tài khoản pending, không vỡ", r.d.user?.status === "pending");

// 10. Kiểm tra định kỳ → khóa → tự mở lại khi quay lại
await d1.run("UPDATE users SET ib_checked_at = 0 WHERE email = 'vip@gmail.com'");
await d1.run("UPDATE users SET ib_exempt = 1 WHERE email <> 'vip@gmail.com'");
ibAnswers.set("vip@gmail.com", { brokers: [{ broker: "Vantage", status: "not_in_kn" }] });
n = telegram.length;
const rc = await recheckOnce();
for (let i = 0; i < 200 && !tgSince(n).some((m) => m.text.includes("Đã tự khóa")); i++) await new Promise((r) => setTimeout(r, 50));
check("định kỳ: rời KN → khóa + báo admin", rc.locked === 1 && (await db.findByEmail("vip@gmail.com"))?.status === "locked" && tgSince(n).some((m) => m.text.includes("Đã tự khóa")), rc);
check("định kỳ: khách bị khóa mất quyền ngay", (await v.get("/api/secret")).status === 401);
ibAnswers.set("vip@gmail.com", { brokers: [{ broker: "Vantage", status: "in_kn", last_trade: today }] });
r = await v.post("/api/auth/google", { credential: googleToken("vip@gmail.com", { sub: (await db.findByEmail("vip@gmail.com"))!.google_sub! }) });
check("khách quay lại hệ thống KN → đăng nhập là tự mở lại", r.d.user?.status === "active", r.d.user?.status);
ibAnswers.set("vip@gmail.com", "down");
await d1.run("UPDATE users SET ib_checked_at = 0 WHERE email = 'vip@gmail.com'");
await recheckOnce();
check("định kỳ: API lỗi → không khóa nhầm", (await db.findByEmail("vip@gmail.com"))?.status === "active");
process.env.IB_CHECK_MODE = "manual";

// 11. Admin khóa / cấm
await boss.post("/api/users/status", { username: (await db.findByEmail("khach1@gmail.com"))!.username, status: "banned" });
r = await new Client().post("/api/auth/login", { login: "khach1@gmail.com", password: "GoogleUser#1" });
check("tài khoản bị cấm không đăng nhập được", r.status === 403 && r.d.code === "banned");
check("phiên cũ của tài khoản bị cấm mất hiệu lực", (await k1.get("/api/secret")).status === 401);
r = await boss.post("/api/users/status", { username: "boss", status: "locked" });
check("admin không tự khóa mình", r.status === 400);

// 12. Chống dò mật khẩu
const bad = new Client();
for (let i = 0; i < 10; i++) await bad.post("/api/auth/login", { login: "import2@gmail.com", password: "sai" + i });
r = await bad.post("/api/auth/login", { login: "import2@gmail.com", password: "KhacNua#2026" });
check("sai 10 lần → khóa tạm 15 phút", r.status === 429);

// 13. Token Google giả / sai ứng dụng / hết hạn
const t = googleToken("hacker@gmail.com");
const forged = t.split("."); forged[1] = b64u(JSON.stringify({ ...JSON.parse(Buffer.from(forged[1], "base64").toString()), email: "boss@gmail.com" }));
check("token bị sửa → từ chối", (await new Client().post("/api/auth/google", { credential: forged.join(".") })).status === 401);
check("token của ứng dụng khác → từ chối", (await new Client().post("/api/auth/google", { credential: googleToken("x@gmail.com", { aud: "other" }) })).status === 401);
check("email đã gắn Google khác → từ chối", (await new Client().post("/api/auth/google", { credential: googleToken("import1@gmail.com", { sub: "nguoi-khac" }) })).d.code === "google_mismatch");
check("token hết hạn → từ chối", (await new Client().post("/api/auth/google", { credential: googleToken("x@gmail.com", { exp: 1000 }) })).status === 401);

// 14. Mật khẩu kiểu cũ (Python/Mongo) vẫn dùng được và được băm lại
const salt = "abc123";
await db.createUser({ username: "olduser", email: "old@gmail.com", status: "active", password_hash: `${salt}:${createHash("sha256").update(`${salt}|cu123456`).digest("hex")}` });
r = await new Client().post("/api/auth/login", { login: "olduser", password: "cu123456" });
check("mật khẩu kiểu cũ đăng nhập được", r.d.ok === true);
check("…và được băm lại bằng scrypt", (await db.getUser("olduser"))?.password_hash?.startsWith("scrypt$") === true);

// 15. Lệnh Live chỉ ghi phần thay đổi + khôi phục
await db.ordersSave([{ id: "a", recv_ts: 1, state: "open" }, { id: "b", recv_ts: 2, test: true }]);
await db.ordersSave([{ id: "a", recv_ts: 1, state: "closed", result: "win" }, { id: "b", recv_ts: 2, test: true }]);
await db.ordersDeleteTest();
const loaded = await db.ordersLoad();
check("Lệnh Live: lưu / cập nhật / xoá lệnh test / nạp lại", loaded.length === 1 && loaded[0].state === "closed", loaded);
await db.noteSave({ ai_text: "x", ts: 5 });
check("Bài AI: lưu và nạp lại", (await db.noteLoad())?.ai_text === "x");

// 16. Bộ đọc API KN Portal
const p = parseIbResponse({ results: [{ san: "Vantage", result: "Đã có", care: "Vượng", lastTrade: "09/12/2026", accounts: [{ so_tk: "1" }] }] });
check("đọc phản hồi biến thể (results/san/Đã có/dd/mm/yyyy)", p.inKn && p.broker === "Vantage" && p.lastTrade === "2026-12-09" && p.account === "1", p);
check("verdict: không gọi được API → unknown (không khóa)", verdict({ ...p, ok: false }) === "unknown");

const st = await boss.get("/api/admin/stats");
check("thống kê admin", typeof st.d.users_total === "number" && st.d.users_total >= 8, st.d);
check("nhật ký admin có ghi", ((await boss.get("/api/admin/logs")).d.logs ?? []).some((l: { action: string }) => l.action === "approve"));

// 17. Hạn dùng: khách IB được duyệt → 30 ngày → hết hạn bị chặn → xin gia hạn → admin gia hạn
const DAY = 86400;
const ib = new Client();
r = await ib.post("/api/auth/google", { credential: googleToken("ib1@gmail.com", { sub: "sub-ib1" }) });
const ibName = r.d.user.username as string;
check("khách IB mới → pending, chưa có hạn", r.d.user.status === "pending" && r.d.user.access_ok === false && r.d.user.access_until === null, r.d.user);
r = await boss.post("/api/admin/users/approve", { username: ibName, kind: "ib", ib_broker: "Exness", ib_account: "555" });
check("admin duyệt khách IB → trả hạn dùng", r.d.ok && r.d.access_until > Date.now() / 1000 + 29 * DAY, r.d);
r = await ib.get("/api/auth/me");
check("khách IB: loại ib, còn 30 ngày", r.d.user.access_kind === "ib" && r.d.user.days_left === 30 && r.d.user.access_ok === true, r.d.user);
check("khách IB vào được dashboard", (await ib.get("/api/secret")).status === 200);
await d1.run("UPDATE users SET access_until = ? WHERE username = ?", Date.now() / 1000 - 10, ibName); db.forgetSessions(ibName);
r = await ib.get("/api/secret");
check("hết hạn → bị chặn 403 expired (tài khoản vẫn active)", r.status === 403 && r.d.expired === true && r.d.status === "active" && r.d.access_kind === "ib", r.d);
check("hết hạn → /api/auth/me vẫn xem được, access_ok=false", (await ib.get("/api/auth/me")).d.user.access_ok === false);
r = await boss.get("/api/users?status=expired");
check("admin lọc 'đã hết hạn' thấy khách", r.d.users.some((u: { username: string }) => u.username === ibName), r.d.total);
n = telegram.length;
r = await ib.post("/api/auth/renew-request");
await waitTgText(n, "Khách xin gia hạn");
check("khách IB xin gia hạn → chờ admin + báo Telegram", r.d.ok && r.d.pending === true && tgSince(n).some((m) => m.text.includes("Khách xin gia hạn")), tgSince(n).map((m) => m.text.slice(0, 40)));
r = await boss.get("/api/users?status=renew");
check("admin lọc 'đang xin gia hạn' thấy khách", r.d.users.some((u: { username: string }) => u.username === ibName));
r = await boss.post("/api/admin/access/grant", { usernames: [ibName] });
check("admin gia hạn → 1 khách", r.d.ok && r.d.renewed === 1, r.d);
r = await ib.get("/api/auth/me");
check("sau gia hạn: còn 30 ngày, hết cờ xin gia hạn, vào lại được", r.d.user.days_left === 30 && r.d.user.renew_requested_at === null && (await ib.get("/api/secret")).status === 200, r.d.user);
await boss.post("/api/admin/access/grant", { usernames: [ibName], days: 30 });
check("gia hạn sớm cộng nối tiếp → 60 ngày", (await ib.get("/api/auth/me")).d.user.days_left === 60);
r = await boss.get(`/api/admin/access/history?username=${ibName}`);
check("lịch sử gia hạn có 3 dòng", r.d.grants?.length === 3, r.d.grants?.length);
r = await boss.post("/api/admin/access/set", { username: ibName, kind: "ib", until: null });
check("admin thu hồi hạn → chặn ngay", r.d.ok && (await ib.get("/api/secret")).status === 403);
await boss.post("/api/admin/access/grant", { usernames: [ibName], days: 30 });

// 18. Khách ngoài mua gói
const ngoai = new Client();
r = await ngoai.post("/api/auth/google", { credential: googleToken("ngoai@gmail.com", { sub: "sub-ngoai" }) });
const ngoaiName = r.d.user.username as string;
r = await ngoai.get("/api/plans");
check("khách chờ duyệt xem được gói (1 tháng, 3 tháng)", r.d.plans?.length === 2 && r.d.plans[0].code === "m1" && r.d.plans[0].days === 30, r.d.plans);
r = await ngoai.post("/api/vip/submit", { plan: "lifetime", method: "vietqr" });
check("gói không có → lỗi", r.status === 400, r.d);
n = telegram.length;
r = await ngoai.post("/api/vip/submit", { plan: "m1", method: "vietqr" });
await waitTgText(n, "Yêu cầu thanh toán");
const payId = r.d.payment_id as string;
check("khách chờ duyệt tạo yêu cầu mua gói 1 tháng + báo admin", r.status === 201 && r.d.amount_vnd === 1200000 && /^KN[0-9A-F]{8}$/.test(payId) && tgSince(n).some((m) => m.text.includes("Yêu cầu thanh toán")), r.d);
check("chưa xác nhận → vẫn chưa vào được", (await ngoai.get("/api/secret")).status === 403);
r = await boss.post("/api/vip/update-status", { payment_id: payId, status: "confirmed" });
r = await ngoai.get("/api/auth/me");
check("admin xác nhận → khách mở, loại paid, 30 ngày", r.d.user.status === "active" && r.d.user.access_kind === "paid" && r.d.user.days_left === 30, r.d.user);
check("…và vào được dashboard", (await ngoai.get("/api/secret")).status === 200);
await boss.post("/api/vip/update-status", { payment_id: payId, status: "confirmed" });
check("xác nhận lại lần 2 không cộng thêm ngày", (await ngoai.get("/api/auth/me")).d.user.days_left === 30);
r = await ngoai.post("/api/auth/renew-request");
check("khách mua gói xin gia hạn → phải thanh toán", r.status === 400 && r.d.code === "need_payment");
const pay2 = (await ngoai.post("/api/vip/submit", { plan: "m3", method: "vietqr" })).d.payment_id;
await boss.post("/api/vip/update-status", { payment_id: pay2, status: "confirmed" });
check("mua gia hạn 3 tháng → cộng nối tiếp 120 ngày", (await ngoai.get("/api/auth/me")).d.user.days_left === 120);

// 18b. Tắt thanh toán (mặc định): không thấy gói, không tạo được yêu cầu
process.env.PAYMENTS_ENABLED = "0";
r = await ngoai.get("/api/plans");
check("tắt thanh toán → không có gói", r.d.payments === false && r.d.plans.length === 0, r.d);
r = await ngoai.post("/api/vip/submit", { plan: "m1", method: "vietqr" });
check("tắt thanh toán → không tạo được yêu cầu", r.status === 403 && r.d.code === "payments_off", r.d);
check("tắt thanh toán → /api/auth/config báo payments=false", (await ngoai.get("/api/auth/config")).d.payments === false);
process.env.PAYMENTS_ENABLED = "1";

// 18c. Đăng ký bằng email + mật khẩu (chỉ khi ALLOW_PASSWORD_REGISTER=1)
r = await new Client().post("/api/auth/register", { email: "dk1@gmail.com", password: "MatKhau#2026", full_name: "Đăng Ký Một" });
check("tắt đăng ký mật khẩu (mặc định) → từ chối", r.status === 403, r.d);
process.env.ALLOW_PASSWORD_REGISTER = "1";
check("bật → /api/auth/config báo allow_register", (await new Client().get("/api/auth/config")).d.allow_register === true);
r = await new Client().post("/api/auth/register", { email: "dk1@gmail.com", password: "ngan", full_name: "x" });
check("mật khẩu ngắn → lỗi", r.status === 400);
r = await new Client().post("/api/auth/register", { email: "dk1@gmail.com", password: "MatKhau#2026", full_name: "Đăng Ký Một" });
check("đăng ký bằng email + họ tên + mật khẩu (tự đặt tên đăng nhập)", r.status === 201 && r.d.username === "dk1", r.d);
r = await new Client().post("/api/auth/register", { email: "DK1@gmail.com", password: "MatKhau#2026" });
check("email trùng → 409", r.status === 409);
const dk = new Client();
r = await dk.post("/api/auth/login", { login: "dk1@gmail.com", password: "MatKhau#2026" });
check("đăng nhập được, trạng thái chờ duyệt, chưa vào dashboard", r.d.ok && r.d.user.status === "pending" && r.d.user.full_name === "Đăng Ký Một" && (await dk.get("/api/secret")).status === 403, r.d.user?.status);
delete process.env.ALLOW_PASSWORD_REGISTER;

// 19. Khách ngoài admin cho dùng thử
const free = new Client();
r = await free.post("/api/auth/google", { credential: googleToken("free@gmail.com", { sub: "sub-free" }) });
const freeName = r.d.user.username as string;
r = await free.post("/api/auth/claim", { outside: true, full_name: "", phone: "" });
check("khách ngoài: thiếu họ tên / liên hệ → lỗi", r.status === 400, r.d);
n = telegram.length;
r = await free.post("/api/auth/claim", { outside: true, full_name: "Khách Ngoài", phone: "0901234567", note: "biết KN qua anh Nam" });
await waitTgText(n, "0901234567");
check("khách ngoài gửi form liên hệ → vẫn pending, lưu họ tên + SĐT + ghi chú", r.d.ok && r.d.user.status === "pending" && r.d.user.full_name === "Khách Ngoài", r.d.user);
const fu = await db.getUser(freeName);
check("hồ sơ có phone, claim_note gắn nhãn khách ngoài, không có sàn", fu?.phone === "0901234567" && fu.claim_note.startsWith("[Khách ngoài]") && fu.claim_broker === "", fu?.claim_note);
check("Telegram báo admin kèm SĐT", tgSince(n).some((m) => m.text.includes("0901234567") && m.text.includes("Khách ngoài")));
r = await boss.post("/api/admin/users/approve", { username: freeName, kind: "manual", days: 7 });
r = await free.get("/api/auth/me");
check("admin duyệt khách ngoài 7 ngày → manual", r.d.user.access_kind === "manual" && r.d.user.days_left === 7 && (await free.get("/api/secret")).status === 200, r.d.user);
check("loại khách sai → lỗi", (await boss.post("/api/admin/users/approve", { username: "free", kind: "vip" })).status === 400);

// 20. Gói do admin sửa
r = await boss.post("/api/admin/plans", { code: "m1", name: "1 tháng", days: 30, price_vnd: 990000 });
check("admin sửa giá gói", r.d.ok && (await ngoai.get("/api/plans")).d.plans[0].price_vnd === 990000);
await boss.post("/api/admin/plans", { code: "m3", name: "3 tháng", days: 90, price_vnd: 2880000, active: false });
check("tắt gói → khách không thấy", (await ngoai.get("/api/plans")).d.plans.length === 1);
check("khách không sửa được gói", (await ngoai.post("/api/admin/plans", { code: "x", days: 1, price_vnd: 1 })).status === 403);

// 21. Giới hạn 2 thiết bị
const dev2 = new Client(), dev3 = new Client();
await dev2.post("/api/auth/google", { credential: googleToken("ib1@gmail.com", { sub: "sub-ib1" }) });
await dev3.post("/api/auth/google", { credential: googleToken("ib1@gmail.com", { sub: "sub-ib1" }) });
check("đăng nhập thiết bị thứ 3 → thiết bị cũ nhất bị đăng xuất", (await ib.get("/api/secret")).status === 401 && (await dev2.get("/api/secret")).status === 200 && (await dev3.get("/api/secret")).status === 200);
check("admin không bị giới hạn thiết bị", (await boss.get("/api/secret")).status === 200);
await boss.post("/api/admin/users/logout-all", { username: ibName });
check("admin đăng xuất mọi thiết bị của khách", (await dev2.get("/api/secret")).status === 401 && (await dev3.get("/api/secret")).status === 401);

// 22. Chế độ API: khách IB còn giao dịch xin gia hạn → tự gia hạn; khách mua gói không bị kiểm tra IB
process.env.IB_CHECK_MODE = "api";
ibAnswers.set("ib1@gmail.com", { brokers: [{ broker: "Exness", status: "in_kn", last_trade: today }] });
await d1.run("UPDATE users SET access_until = ? WHERE username = ?", Date.now() / 1000 - 10, ibName); db.forgetSessions(ibName);
const ibAgain = new Client();
await ibAgain.post("/api/auth/google", { credential: googleToken("ib1@gmail.com", { sub: "sub-ib1" }) });
r = await ibAgain.post("/api/auth/renew-request");
check("API: khách IB còn giao dịch xin gia hạn → gia hạn ngay", r.d.renewed === true && r.d.user.days_left === 30, r.d);
await d1.run("UPDATE users SET ib_exempt = 1");
await d1.run("UPDATE users SET ib_exempt = 0, ib_checked_at = 0 WHERE username IN (?, ?)", ngoaiName, ibName);
await d1.run("UPDATE users SET access_until = ? WHERE username = ?", Date.now() / 1000 + DAY, ibName);
await recheckOnce();
check("định kỳ: khách mua gói không bị khóa vì không thuộc KN", (await db.getUser(ngoaiName))?.status === "active");
check("định kỳ: khách IB còn giao dịch, sắp hết hạn → tự gia hạn", ((await db.getUser(ibName))?.access_until ?? 0) > Date.now() / 1000 + 30 * DAY);
process.env.IB_CHECK_MODE = "manual";

// 23. Tin tổng hợp + thống kê hạn dùng
n = telegram.length;
await d1.run("UPDATE users SET access_until = ? WHERE username = ?", Date.now() / 1000 + 2 * DAY, ngoaiName);
r = await boss.post("/api/admin/access/digest");
await waitTgText(n, "Hạn dùng hôm nay");
check("tin tổng hợp gửi admin có khách sắp hết hạn", r.d.ok && tgSince(n).some((m) => m.text.includes("Hạn dùng hôm nay") && m.text.includes("ngoai@gmail.com")));
const st2 = (await boss.get("/api/admin/stats")).d;
check("thống kê hạn dùng", st2.access_expiring >= 1 && st2.access_ok >= 3 && st2.revenue_month === 1200000 + 2880000, st2);

// 24. Chuyển dữ liệu cũ: DB chưa có cột hạn dùng → khách đang hoạt động được tặng 30 ngày, admin thành staff
await d1.run("DROP INDEX IF EXISTS users_access");
for (const c of ["access_kind", "access_until", "renew_requested_at"]) await d1.run(`ALTER TABLE users DROP COLUMN ${c}`);
await (db as unknown as { migrate(): Promise<void> }).migrate();
db.forgetSessions("boss");
const mig = await db.findByEmail("import1@gmail.com"), bossU = await db.getUser("boss"), pend = await db.findByEmail("la@gmail.com");
check("chuyển dữ liệu: khách active → ib 30 ngày", mig?.access_kind === "ib" && Math.round(((mig.access_until ?? 0) - Date.now() / 1000) / DAY) === 30, mig?.access_kind);
check("chuyển dữ liệu: admin → staff, khách chờ duyệt không được cấp", bossU?.access_kind === "staff" && pend?.access_until == null && (await boss.get("/api/secret")).status === 200);

server.close();
console.log(fail ? `\n❌ ${fail} lỗi` : "\n✅ Tất cả đều đạt");
process.exit(fail ? 1 : 0);
