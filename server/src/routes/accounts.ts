/**
 * API tài khoản: đăng nhập Google / mật khẩu, chờ duyệt (xác minh khách thuộc hệ thống KN),
 * đổi mật khẩu, quản trị thành viên, nhập danh sách, thanh toán VIP.
 */
import { Router, type Request, type Response } from "express";
import { config } from "../config.js";
import { ACCESS_KINDS, db, isEmail, publicUser, sessionCookie, STATUSES, type AccessKind, type ImportRow, type Session, type Status } from "../db/store.js";
import { addTgSignal } from "../orders/service.js";
import { checkBot, feedConfig, feedStatus, feedToken, feedTokenIsOwn, parseTgSignal, saveFeedConfig, saveFeedToken } from "../orders/tgfeed.js";
import { notifyPayment, notifyRenewRequest, sendDigest } from "../access/service.js";
import { verifyGoogleIdToken } from "../auth/google.js";
import { review, recheckOnce } from "../ib/flow.js";

import { BROKERS, checkIb, checkLink, verdict } from "../ib/verifier.js";

export const accountRouter = Router();

type Req = Request & { account?: Session };
const userOf = (req: Request) => (req as Req).account;
const cookieToken = (req: Request) => (req.headers.cookie ?? "").split(";").map((x) => x.trim()).find((x) => x.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1) ?? "";
const asyncRoute = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
  void fn(req, res).catch((e) => { if (!res.headersSent) res.status(503).json({ error: e instanceof Error ? e.message : String(e) }); });
};
const setSession = (res: Response, token: string, ttl: number) =>
  res.cookie(sessionCookie, token, { maxAge: ttl * 1000, httpOnly: true, sameSite: "lax", path: "/", secure: config.publicUrl().startsWith("https://") });

/** Có phiên (mọi trạng thái trừ banned). */
async function requireSession(req: Request, res: Response) {
  const s = await db.session(cookieToken(req));
  if (!s) { res.status(401).json({ error: "Chưa đăng nhập" }); return false; }
  if (s.status === "banned") { res.status(403).json({ error: "Tài khoản đã bị khóa" }); return false; }
  (req as Req).account = s;
  return true;
}
/** Có phiên đang hoạt động (đã duyệt, không còn mật khẩu tạm). */
async function requireActive(req: Request, res: Response) {
  if (!await requireSession(req, res)) return false;
  const s = userOf(req)!;
  if (s.status !== "active" || s.must_change_password) { res.status(403).json({ error: s.must_change_password ? "Cần đổi mật khẩu trước" : "Tài khoản chưa được duyệt" }); return false; }
  return true;
}
async function requireAdmin(req: Request, res: Response) {
  if (!await requireActive(req, res)) return false;
  if (userOf(req)?.role !== "admin") { res.status(403).json({ error: "Không có quyền quản trị" }); return false; }
  return true;
}
const actor = (req: Request) => userOf(req)?.username ?? "admin";
/** Số thiết bị tối đa: admin không giới hạn. */
const devicesFor = (role: string) => (role === "admin" ? 0 : config.access.maxDevices());

/** Giới hạn đơn giản theo IP: tối đa `max` lần / `windowMs` cho mỗi nhóm (chống spam đăng nhập / tạo yêu cầu). */
const hits = new Map<string, { n: number; at: number }>();
function rateLimited(req: Request, group: string, max: number, windowMs: number) {
  const key = `${group}|${req.ip}`;
  const h = hits.get(key);
  if (!h || Date.now() - h.at > windowMs) { hits.set(key, { n: 1, at: Date.now() }); if (hits.size > 20_000) hits.clear(); return false; }
  h.n++;
  return h.n > max;
}

/** Thông tin nhận tiền (chỉ những gì admin đã cấu hình). */
function payInfo() {
  const p = config.pay;
  return {
    bank: p.bankId() && p.bankAccount() ? { id: p.bankId(), account: p.bankAccount(), owner: p.bankOwner() } : null,
    usdt_trc20: p.usdtTrc20() || null, usdt_bep20: p.usdtBep20() || null,
    admin_telegram_url: config.adminTelegramUrl(),
  };
}

/** Chống dò mật khẩu: tối đa 10 lần sai / 15 phút cho mỗi IP + tên đăng nhập. */
const fails = new Map<string, { n: number; at: number }>();
function tooMany(key: string) {
  const f = fails.get(key);
  if (!f || Date.now() - f.at > 15 * 60_000) return false;
  return f.n >= 10;
}
function failed(key: string) {
  const f = fails.get(key);
  if (!f || Date.now() - f.at > 15 * 60_000) fails.set(key, { n: 1, at: Date.now() });
  else f.n++;
  if (fails.size > 10_000) fails.clear();
}

// ───────────────────────────── công khai ─────────────────────────────

/** Cấu hình cho trang /auth. */
accountRouter.get("/api/auth/config", (_req, res) => {
  res.json({
    db: db.configured, google_client_id: config.googleClientId(), allow_register: config.allowPasswordRegister(),
    admin_telegram_url: config.adminTelegramUrl(), ib_register_url: config.ibRegisterUrl(), ib_mode: config.ib.mode(), brokers: BROKERS,
    access_days: config.access.days(), warn_days: config.access.warnDays(), payments: config.pay.enabled(),
  });
});

accountRouter.post("/api/auth/google", asyncRoute(async (req, res) => {
  if (rateLimited(req, "google", 30, 10 * 60_000)) { res.status(429).json({ error: "Thử quá nhiều lần. Đợi vài phút rồi thử lại." }); return; }
  const credential = String(req.body?.credential ?? "");
  if (!credential) { res.status(400).json({ error: "Thiếu thông tin đăng nhập Google" }); return; }
  let g;
  try { g = await verifyGoogleIdToken(credential); }
  catch (e) { res.status(401).json({ error: (e as Error).message }); return; }

  const isAdminEmail = config.adminEmails().includes(g.email);
  let user = await db.findByGoogle(g.sub) ?? await db.findByEmail(g.email);
  let why: "signup" | "login" = "login";
  if (!user) {
    user = await db.createUser({ email: g.email, full_name: g.name, avatar: g.picture, google_sub: g.sub, source: "google",
      status: isAdminEmail ? "active" : "pending", role: isAdminEmail ? "admin" : "member",
      ...(isAdminEmail ? { approved_by: "ADMIN_EMAILS", approved_at: Date.now() / 1000, access_kind: "staff" as const } : {}) });
    why = "signup";
  } else {
    if (user.google_sub && user.google_sub !== g.sub) {
      // Email này đã gắn với một tài khoản Google khác (vd email Workspace bị cấp lại cho người khác) → không cho vào.
      res.status(403).json({ error: "Email này đã liên kết với một tài khoản Google khác. Liên hệ admin qua Telegram.", code: "google_mismatch", admin_telegram_url: config.adminTelegramUrl() });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (!user.google_sub) patch.google_sub = g.sub;
    if (g.picture && user.avatar !== g.picture) patch.avatar = g.picture;
    if (!user.full_name || user.full_name === user.email?.split("@")[0]) { if (g.name) patch.full_name = g.name; }
    if (isAdminEmail && (user.role !== "admin" || user.status !== "active" || user.access_kind !== "staff")) Object.assign(patch, { role: "admin", status: "active", lock_reason: "", access_kind: "staff" });
    if (Object.keys(patch).length) { await db.patchUser(user.username, patch); user = (await db.getUser(user.username))!; }
  }
  if (user.status === "banned") { res.status(403).json({ error: "Tài khoản đã bị khóa. Liên hệ admin qua Telegram.", code: "banned", admin_telegram_url: config.adminTelegramUrl() }); return; }
  if (user.status !== "active") user = await review(user, why);
  const { token, ttl } = await db.createSession(user.username, req.body?.remember !== false, devicesFor(user.role));
  setSession(res, token, ttl);
  res.json({ ok: true, user: publicUser(user) });
}));

accountRouter.post("/api/auth/login", asyncRoute(async (req, res) => {
  const login = String(req.body?.login ?? "").trim();
  const password = String(req.body?.password ?? "");
  if (!login || !password) { res.status(400).json({ error: "Thiếu thông tin đăng nhập" }); return; }
  const key = `${req.ip}|${login.toLowerCase()}`;
  if (tooMany(key)) { res.status(429).json({ error: "Sai quá nhiều lần. Thử lại sau 15 phút." }); return; }
  const result = await db.loginPassword(login, password);
  if (!result.ok) {
    if (result.code === "wrong") { failed(key); await new Promise((r) => setTimeout(r, 800)); }
    res.status(result.code === "wrong" ? 401 : 403).json({ error: result.error, code: result.code, admin_telegram_url: config.adminTelegramUrl() });
    return;
  }
  fails.delete(key);
  let user = result.user;
  if (user.status !== "active") user = await review(user, "login");
  const { token, ttl } = await db.createSession(user.username, Boolean(req.body?.remember), devicesFor(user.role));
  setSession(res, token, ttl);
  res.json({ ok: true, user: publicUser(user) });
}));

/** SĐT (≥ 9 chữ số) hoặc tên Zalo/Telegram dạng @ten — để admin liên hệ. Trả "" nếu không hợp lệ. */
function contactOf(raw: unknown): string {
  const v = String(raw ?? "").trim().slice(0, 60);
  return v.replace(/\D/g, "").length >= 9 || /^@?[A-Za-z0-9_]{5,}$/.test(v) ? v : "";
}
const NEED_CONTACT = "Vui lòng nhập số điện thoại / Zalo / Telegram để admin liên hệ";

accountRouter.post("/api/auth/register", asyncRoute(async (req, res) => {
  if (rateLimited(req, "register", 10, 60 * 60_000)) { res.status(429).json({ error: "Thử quá nhiều lần. Đợi một lúc rồi thử lại." }); return; }
  if (!config.allowPasswordRegister()) { res.status(403).json({ error: "Vui lòng đăng ký bằng Gmail" }); return; }
  const email = String(req.body?.email ?? "").trim();
  const password = String(req.body?.password ?? "");
  if (!isEmail(email) || password.length < 8) { res.status(400).json({ error: "Email hợp lệ và mật khẩu tối thiểu 8 ký tự." }); return; }
  const phone = contactOf(req.body?.phone);
  if (!phone) { res.status(400).json({ error: NEED_CONTACT }); return; }
  let username = String(req.body?.username ?? "").trim();
  if (username && !/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) { res.status(400).json({ error: "Tên đăng nhập 3–32 ký tự (chữ, số, . _ -)" }); return; }
  if (!username) username = await db.uniqueUsername(email.toLowerCase());          // không nhập → lấy từ phần trước @ của email
  const fullName = String(req.body?.full_name ?? "").trim() || username;
  const result = await db.register(username, email, password, fullName);
  if (result.conflict) { res.status(409).json({ error: "Email này đã đăng ký. Hãy đăng nhập (hoặc nhắn admin nếu quên mật khẩu)." }); return; }
  await db.patchUser(username, { phone });
  const user = await db.getUser(username);
  if (user) await review(user, "signup");
  res.status(201).json({ ok: true, username, message: "Đăng ký thành công — tài khoản đang chờ xác minh" });
}));

accountRouter.post("/api/auth/logout", asyncRoute(async (req, res) => {
  await db.logout(cookieToken(req));
  res.clearCookie(sessionCookie, { httpOnly: true, sameSite: "lax", path: "/" });
  res.json({ ok: true });
}));

accountRouter.get("/api/auth/me", asyncRoute(async (req, res) => {
  const s = await db.session(cookieToken(req));
  if (!s) { res.status(401).json({ error: "Chưa đăng nhập" }); return; }
  const user = await db.getUser(s.username);
  if (!user) { res.status(401).json({ error: "Chưa đăng nhập" }); return; }
  res.json({ ok: true, username: user.username, role: user.role, status: user.status, user: publicUser(user), admin_telegram_url: config.adminTelegramUrl() });
}));

/** Đổi mật khẩu (hoặc đặt mật khẩu lần đầu cho tài khoản chỉ có Google / tài khoản import). */
accountRouter.post("/api/auth/change-password", asyncRoute(async (req, res) => {
  if (!await requireSession(req, res)) return;
  const next = String(req.body?.new_password ?? "");
  if (next.length < 8 || next.length > 128) { res.status(400).json({ error: "Mật khẩu mới cần 8–128 ký tự" }); return; }
  const r = await db.changePassword(userOf(req)!.username, String(req.body?.current_password ?? ""), next, cookieToken(req));
  if (!r.ok) { res.status(400).json({ error: r.error }); return; }
  res.json({ ok: true, message: "Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất." });
}));

/** Khách chờ duyệt / bị khóa gửi thông tin tài khoản sàn để admin (hoặc API) kiểm tra. */
accountRouter.post("/api/auth/claim", asyncRoute(async (req, res) => {
  if (!await requireSession(req, res)) return;
  const s = userOf(req)!;
  if (s.status === "active") { res.json({ ok: true, user: publicUser((await db.getUser(s.username))!) }); return; }
  const broker = String(req.body?.broker ?? "").trim();
  const account = String(req.body?.account ?? "").trim().slice(0, 40);
  let note = String(req.body?.note ?? "").trim().slice(0, 300);
  const outside = Boolean(req.body?.outside);
  // Cả khách KN lẫn khách ngoài đều phải để lại số điện thoại / Zalo / Telegram cho admin liên hệ.
  const phone = contactOf(req.body?.phone);
  if (!phone) { res.status(400).json({ error: NEED_CONTACT }); return; }
  if (outside) {
    // Khách ngoài: gửi thông tin liên hệ để admin xem xét (không cần tài khoản sàn).
    const name = String(req.body?.full_name ?? "").trim().slice(0, 80);
    if (name.length < 2) { res.status(400).json({ error: "Vui lòng nhập họ tên" }); return; }
    note = `[Khách ngoài] ${note}`.trim();
    await db.patchUser(s.username, { full_name: name, phone });
  } else {
    await db.patchUser(s.username, { phone });
  }
  if (broker && !(BROKERS as readonly string[]).includes(broker)) { res.status(400).json({ error: "Sàn không hợp lệ" }); return; }
  if (!outside && (broker === "VT Markets" || broker === "HFM") && !account) { res.status(400).json({ error: `${broker} cần số tài khoản / userId` }); return; }
  const user = await db.getUser(s.username);
  if (!user) { res.status(401).json({ error: "Chưa đăng nhập" }); return; }
  if (user.claim_at && Date.now() / 1000 - user.claim_at < 60) { res.status(429).json({ error: "Vừa gửi xong — đợi 1 phút rồi thử lại" }); return; }
  await db.patchUser(user.username, { claim_broker: outside ? "" : broker, claim_account: outside ? "" : account, claim_note: note, claim_at: Date.now() / 1000, ...(user.status === "locked" ? { status: "pending" } : {}) });
  const updated = await review((await db.getUser(user.username))!, "claim");
  res.json({ ok: true, user: publicUser(updated) });
}));

/**
 * Khách đã hết hạn / sắp hết hạn bấm "Xin gia hạn" (khách IB, khách ngoài được duyệt).
 * Chế độ API: khách IB còn giao dịch → gia hạn ngay. Còn lại → báo admin.
 */
accountRouter.post("/api/auth/renew-request", asyncRoute(async (req, res) => {
  if (!await requireSession(req, res)) return;
  const u = await db.getUser(userOf(req)!.username);
  if (!u) { res.status(401).json({ error: "Chưa đăng nhập" }); return; }
  if (u.status !== "active") { res.status(400).json({ error: "Tài khoản chưa được duyệt" }); return; }
  if (u.access_kind === "paid" && config.pay.enabled()) { res.status(400).json({ error: "Gói mua cần thanh toán để gia hạn", code: "need_payment" }); return; }
  if (u.renew_requested_at && Date.now() / 1000 - u.renew_requested_at < 3600) { res.json({ ok: true, pending: true, user: publicUser(u) }); return; }
  if (config.ib.mode() === "api" && u.access_kind === "ib" && u.email) {
    const c = await checkIb(u.email, { broker: u.ib_broker, account: u.ib_account });
    if (verdict(c) === "ok") {
      await db.grantAccess(u.username, "ib", config.access.days(), "auto:api", "Khách xin gia hạn · còn giao dịch");
      await db.log("auto:api", "renew", u.username, c.lastTrade ?? "");
      res.json({ ok: true, renewed: true, user: publicUser((await db.getUser(u.username))!) });
      return;
    }
  }
  await db.requestRenew(u.username);
  const fresh = (await db.getUser(u.username))!;
  notifyRenewRequest(fresh);
  res.json({ ok: true, pending: true, user: publicUser(fresh) });
}));

/** Gói đang bán + thông tin chuyển khoản (khách đã đăng nhập, kể cả đang chờ duyệt / hết hạn). */
accountRouter.get("/api/plans", asyncRoute(async (req, res) => {
  if (!await requireSession(req, res)) return;
  if (!config.pay.enabled()) { res.json({ plans: [], pay: null, payments: false }); return; }
  res.json({ plans: await db.plans(), pay: payInfo(), payments: true });
}));

accountRouter.get("/api/db/status", asyncRoute(async (_req, res) => { res.json(await db.ping()); }));

// ───────────────────────────── quản trị ─────────────────────────────

accountRouter.get("/api/admin/config", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json({ ib_mode: config.ib.mode(), inactive_days: config.ib.inactiveDays(), recheck_days: config.ib.recheckDays(), brokers: BROKERS, check_url_template: config.ib.checkUrlTemplate(),
    access_days: config.access.days(), warn_days: config.access.warnDays(), max_devices: config.access.maxDevices(), pay: payInfo(), payments: config.pay.enabled() });
}));

accountRouter.get("/api/users", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const page = Number(req.query.page ?? 1), perPage = Number(req.query.per_page ?? 50);
  const r = await db.users(page, perPage, String(req.query.search ?? ""), String(req.query.vip ?? ""), String(req.query.status ?? ""), String(req.query.kind ?? ""), config.access.warnDays());
  res.json({ ...r, users: r.users.map((u) => ({ ...u, check_link: u.email ? checkLink(u.email) : "" })) });
}));

accountRouter.post("/api/users", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const data = req.body as Record<string, unknown>;
  const username = String(data?.username ?? "").trim();
  const email = String(data?.email ?? "").trim();
  if (!username && !email) { res.status(400).json({ error: "Cần email hoặc username" }); return; }
  if (email && !isEmail(email)) { res.status(400).json({ error: "Email không hợp lệ" }); return; }
  if (data.password && String(data.password).length < 8) { res.status(400).json({ error: "Mật khẩu tối thiểu 8 ký tự" }); return; }
  if (username === actor(req) && (data.role && data.role !== "admin" || data.status && data.status !== "active")) { res.status(400).json({ error: "Không tự hạ quyền / khóa chính mình" }); return; }
  const saved = await db.updateUser({ ...data, username }, actor(req));
  await db.log(actor(req), "save_user", saved, Object.keys(data).filter((k) => k !== "password").join(","));
  res.json({ ok: true, username: saved });
}));

accountRouter.post("/api/users/status", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim(), status = String(req.body?.status ?? "");
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!username || !STATUSES.includes(status as Status)) { res.status(400).json({ error: "Tham số không hợp lệ" }); return; }
  if (username === actor(req) && status !== "active") { res.status(400).json({ error: "Không tự khóa chính mình" }); return; }
  const ok = await db.updateStatus(username, status as Status, reason || (status === "locked" ? "Admin khóa" : ""), actor(req), config.access.days());
  if (!ok) { res.status(404).json({ error: "Không tìm thấy tài khoản" }); return; }
  await db.log(actor(req), `status:${status}`, username, reason);
  res.json({ ok });
}));

/** Duyệt khách chờ: mở tài khoản, ghi sàn / số TK đã tra trên KN Portal. */
accountRouter.post("/api/admin/users/approve", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim();
  const user = username ? await db.getUser(username) : null;
  if (!user) { res.status(404).json({ error: "Không tìm thấy tài khoản" }); return; }
  const kind = String(req.body?.kind ?? "ib") as AccessKind;
  if (kind !== "ib" && kind !== "manual") { res.status(400).json({ error: "Loại khách phải là ib hoặc manual" }); return; }
  const days = Math.floor(Number(req.body?.days ?? config.access.days()));
  if (!(days >= 1 && days <= 3650)) { res.status(400).json({ error: "Số ngày 1–3650" }); return; }
  const broker = String(req.body?.ib_broker ?? user.claim_broker ?? "").trim();
  const account = String(req.body?.ib_account ?? user.claim_account ?? "").trim();
  await db.patchUser(user.username, {
    status: "active", lock_reason: "", approved_by: actor(req), approved_at: Date.now() / 1000,
    ...(broker ? { ib_broker: broker } : {}), ...(account ? { ib_account: account } : {}),
    ...(req.body?.ib_staff ? { ib_staff: String(req.body.ib_staff).trim() } : {}),
    ...(req.body?.note ? { admin_note: String(req.body.note).slice(0, 500) } : {}),
  });
  const g = await db.grantAccess(user.username, kind, days, `admin:${actor(req)}`, kind === "ib" ? `Duyệt khách IB ${broker} ${account}`.trim() : "Duyệt khách ngoài");
  await db.log(actor(req), "approve", user.username, `${kind} ${days}d ${broker} ${account}`.trim());
  res.json({ ok: true, access_until: g?.until ?? null });
}));

/** Từ chối: khóa với lý do (khách vẫn thấy lý do và có thể gửi lại thông tin TK sàn). */
accountRouter.post("/api/admin/users/reject", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim();
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300) || "Chưa tìm thấy tài khoản sàn thuộc hệ thống KN";
  const ok = await db.updateStatus(username, "locked", reason, actor(req));
  if (!ok) { res.status(404).json({ error: "Không tìm thấy tài khoản" }); return; }
  await db.log(actor(req), "reject", username, reason);
  res.json({ ok: true });
}));

/** Cấp mật khẩu tạm — trả mật khẩu 1 lần để admin gửi qua Telegram. Khách phải đổi ở lần đăng nhập đầu. */
accountRouter.post("/api/admin/users/temp-password", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim();
  const pw = username ? await db.setTempPassword(username) : null;
  if (!pw) { res.status(404).json({ error: "Không tìm thấy tài khoản" }); return; }
  await db.log(actor(req), "temp_password", username);
  const u = await db.getUser(username);
  res.json({ ok: true, password: pw, login: u?.email || username });
}));

/** Kiểm tra ngay 1 khách qua API KN Portal (chỉ khi IB_CHECK_MODE=api). Không tự đổi trạng thái — admin quyết định. */
accountRouter.post("/api/admin/users/recheck", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const u = await db.getUser(String(req.body?.username ?? "").trim());
  if (!u?.email) { res.status(404).json({ error: "Không tìm thấy tài khoản / thiếu email" }); return; }
  if (config.ib.mode() !== "api") { res.json({ ok: false, manual: true, check_link: checkLink(u.email) }); return; }
  const c = await checkIb(u.email, { broker: u.claim_broker || u.ib_broker, account: u.claim_account || u.ib_account });
  if (c.ok) await db.patchUser(u.username, { ib_checked_at: c.checkedAt, ib_check_json: JSON.stringify({ brokers: c.brokers, lastTrade: c.lastTrade }) });
  res.json({ ok: c.ok, verdict: verdict(c), check: c });
}));

accountRouter.post("/api/admin/recheck-run", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json(await recheckOnce(50));
}));

/** Nhập hàng loạt: { rows: [{ email, full_name?, phone?, broker?, account?, staff?, vip_tier?, vip_expiry?, note? }] } — tối đa 5000 dòng / lần. */
accountRouter.post("/api/admin/import", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const rows = Array.isArray(req.body?.rows) ? (req.body.rows as ImportRow[]) : null;
  if (!rows || !rows.length) { res.status(400).json({ error: "Không có dòng nào" }); return; }
  if (rows.length > 5000) { res.status(400).json({ error: "Tối đa 5000 dòng mỗi lần" }); return; }
  const r = await db.importUsers(rows, actor(req), config.access.days());
  await db.log(actor(req), "import", "", `thêm ${r.added}, cập nhật ${r.updated}, bỏ qua ${r.skipped}`);
  res.json({ ok: true, ...r });
}));

accountRouter.get("/api/admin/logs", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json({ logs: await db.logs(Number(req.query.limit ?? 100)) });
}));

accountRouter.post("/api/users/delete", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim();
  if (!username) { res.status(400).json({ error: "Thiếu username" }); return; }
  if (username === actor(req)) { res.status(400).json({ error: "Không thể xóa tài khoản đang đăng nhập" }); return; }
  await db.deleteUser(username);
  await db.log(actor(req), "delete", username);
  res.json({ ok: true });
}));

accountRouter.get("/api/admin/stats", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json(await db.stats(config.access.warnDays()));
}));

// ───────────────────────────── hạn dùng (admin) ─────────────────────────────

/** Gia hạn 1 hoặc nhiều khách: { usernames: [...], days?, kind?, note? }. kind trống → giữ loại hiện tại (chưa có → ib). */
accountRouter.post("/api/admin/access/grant", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const names = (Array.isArray(req.body?.usernames) ? req.body.usernames : [req.body?.username]).map((x: unknown) => String(x ?? "").trim()).filter(Boolean) as string[];
  if (!names.length || names.length > 500) { res.status(400).json({ error: "Chọn 1–500 tài khoản" }); return; }
  const days = Math.floor(Number(req.body?.days ?? config.access.days()));
  if (!(days >= 1 && days <= 3650)) { res.status(400).json({ error: "Số ngày 1–3650" }); return; }
  const want = String(req.body?.kind ?? "");
  if (want && !["ib", "manual", "paid"].includes(want)) { res.status(400).json({ error: "Loại khách không hợp lệ" }); return; }
  const note = String(req.body?.note ?? "").slice(0, 300);
  const done: { username: string; until: number }[] = [];
  for (const name of names) {
    const u = await db.getUser(name);
    if (!u) continue;
    const kind = (want || (u.access_kind && u.access_kind !== "staff" ? u.access_kind : "ib")) as "ib" | "manual" | "paid";
    const g = await db.grantAccess(u.username, kind, days, `admin:${actor(req)}`, note || "Gia hạn");
    if (g) done.push({ username: g.username, until: g.until });
  }
  await db.log(actor(req), "renew", done.map((d) => d.username).join(",").slice(0, 900), `${days}d${want ? " " + want : ""}`);
  res.json({ ok: true, renewed: done.length, results: done });
}));

/** Sửa tay: { username, kind, until } — until là giây Unix hoặc null (thu hồi quyền ngay với khách). */
accountRouter.post("/api/admin/access/set", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim();
  const kind = String(req.body?.kind ?? "") as AccessKind | "";
  if (kind && !ACCESS_KINDS.includes(kind as AccessKind)) { res.status(400).json({ error: "Loại khách không hợp lệ" }); return; }
  const until = req.body?.until == null || req.body.until === "" ? null : Number(req.body.until);
  if (until != null && !Number.isFinite(until)) { res.status(400).json({ error: "Hạn không hợp lệ" }); return; }
  if (username === actor(req) && kind !== "staff") { res.status(400).json({ error: "Không tự đổi loại của chính mình" }); return; }
  const ok = await db.setAccess(username, kind, until, actor(req), String(req.body?.note ?? ""));
  if (!ok) { res.status(404).json({ error: "Không tìm thấy tài khoản" }); return; }
  await db.log(actor(req), "access_set", username, `${kind} ${until ?? "null"}`);
  res.json({ ok: true });
}));

accountRouter.get("/api/admin/access/history", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json({ grants: await db.grantsFor(String(req.query.username ?? "").trim()) });
}));

accountRouter.post("/api/admin/access/digest", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json({ ok: await sendDigest(true) });
}));

accountRouter.post("/api/admin/users/logout-all", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim();
  if (!username) { res.status(400).json({ error: "Thiếu username" }); return; }
  await db.logoutAll(username);
  await db.log(actor(req), "logout_all", username);
  res.json({ ok: true });
}));

accountRouter.get("/api/admin/plans", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json({ plans: await db.plans(true) });
}));
accountRouter.post("/api/admin/plans", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  try {
    const code = await db.savePlan(req.body ?? {});
    await db.log(actor(req), "plan", code, JSON.stringify(req.body ?? {}).slice(0, 300));
    res.json({ ok: true, code });
  } catch (e) { res.status(400).json({ error: (e as Error).message }); }
}));

// ───────────────────────────── kết nối MT5 (tín hiệu từ kênh Telegram) ─────────────────────────────

const feedView = () => {
  const cfg = feedConfig();
  return {
    enabled: cfg.enabled, chat_id: cfg.chat_id, has_token: Boolean(feedToken()), own_token: feedTokenIsOwn(),
    running: feedStatus.running, last_poll: feedStatus.lastPoll || null, last_error: feedStatus.lastErr,
    received: feedStatus.received, accepted: feedStatus.accepted, recent: feedStatus.recent,
    chats: [...feedStatus.chats].map(([id, title]) => ({ id, title })),
  };
};
accountRouter.get("/api/admin/mt5-feed", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json(feedView());
}));
/** Lưu cấu hình: { token?, clear_token?, chat_id?, enabled? }. Token chỉ ghi vào file trên máy chủ, không trả lại cho web. */
accountRouter.post("/api/admin/mt5-feed", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const b = req.body ?? {};
  let bot: { username: string; name: string; webhook: string } | null = null;
  const token = typeof b.token === "string" ? b.token.trim() : "";
  if (token) {
    if (!/^\d{6,}:[\w-]{30,}$/.test(token)) { res.status(400).json({ error: "Token bot không đúng dạng (123456:ABC…) — lấy từ @BotFather" }); return; }
    try { bot = await checkBot(token); } catch (e) { res.status(400).json({ error: `Telegram từ chối token: ${(e as Error).message}` }); return; }
    saveFeedToken(token);
  } else if (b.clear_token) saveFeedToken("");
  const patch: { enabled?: boolean; chat_id?: string } = {};
  if (typeof b.chat_id === "string") {
    const id = b.chat_id.trim();
    if (id && !/^-?\d{5,}$/.test(id)) { res.status(400).json({ error: "Id kênh là dãy số dạng -100123456789" }); return; }
    patch.chat_id = id;
  }
  if (typeof b.enabled === "boolean") patch.enabled = b.enabled;
  if (Object.keys(patch).length) saveFeedConfig(patch);
  if (patch.enabled && !feedToken()) { saveFeedConfig({ enabled: false }); res.status(400).json({ error: "Chưa có token bot" }); return; }
  await db.log(actor(req), "mt5_feed", "", `${token ? "đổi token " : ""}${JSON.stringify(patch)}`);
  let check = null as null | { username: string; name: string; webhook: string };
  if (!bot && feedToken()) { try { check = await checkBot(feedToken()); } catch { /* hiện ở last_error */ } }
  res.json({ ok: true, bot: bot ?? check, ...feedView() });
}));
/** Dán thử 1 tin → xem hệ thống đọc ra gì. add=true → thêm thật vào Lệnh Live (đánh dấu TEST). */
accountRouter.post("/api/admin/mt5-feed/test", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const text = String(req.body?.text ?? "").slice(0, 3000);
  let sig = null as ReturnType<typeof parseTgSignal>;
  try { sig = parseTgSignal(text); } catch (e) { res.json({ ok: false, error: (e as Error).message }); return; }
  if (!sig) { res.json({ ok: false, error: "Không phải tin lệnh: cần có BUY/SELL LIMIT|STOP|NOW, Entry, SL, TP" }); return; }
  const added = req.body?.add ? addTgSignal(sig, { uid: `tg|test|${Date.now()}`, ts: Date.now() / 1000, raw: text, test: true }) : "";
  res.json({ ok: true, signal: sig, added });
}));

accountRouter.get("/api/permissions", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.query.username ?? "").trim();
  res.json(username ? await db.permissionGet(username) : await db.permissionList());
}));
accountRouter.post("/api/permissions", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const username = String(req.body?.username ?? "").trim();
  if (!username || !req.body?.permissions || typeof req.body.permissions !== "object") { res.status(400).json({ error: "Thiếu username hoặc permissions" }); return; }
  await db.permissionSet(username, req.body.permissions as Record<string, unknown>);
  res.json({ ok: true });
}));
accountRouter.get("/api/webhook-configs", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json({ configs: await db.webhookConfigs() });
}));
accountRouter.post("/api/webhook-configs", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const name = String(req.body?.name ?? "default").trim();
  await db.saveWebhookConfig(name, req.body as Record<string, unknown>);
  res.json({ ok: true });
}));
accountRouter.get("/api/ib-configs", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json({ configs: await db.ibConfigs() });
}));
accountRouter.post("/api/ib-configs", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  await db.saveIbConfig(req.body as Record<string, unknown>);
  res.json({ ok: true });
}));

// ───────────────────────────── VIP ─────────────────────────────

/** Khách (đang chờ duyệt, đang dùng hoặc đã hết hạn) tạo yêu cầu mua / gia hạn gói. Khách bị khóa thì không. */
accountRouter.post("/api/vip/submit", asyncRoute(async (req, res) => {
  if (!await requireSession(req, res)) return;
  const user = userOf(req)!;
  if (!config.pay.enabled()) { res.status(403).json({ error: "Hiện chưa mở bán gói. Vui lòng liên hệ admin.", code: "payments_off" }); return; }
  if (user.status === "locked") { res.status(403).json({ error: "Tài khoản đang bị khóa. Liên hệ admin." }); return; }
  if (rateLimited(req, "pay", 10, 60 * 60_000)) { res.status(429).json({ error: "Tạo quá nhiều yêu cầu. Đợi một lúc rồi thử lại." }); return; }
  const method = String(req.body?.method ?? "vietqr");
  let payment;
  try { payment = await db.submitPayment(user.username, String(req.body?.plan ?? ""), method, String(req.body?.tx_hash ?? "")); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
  notifyPayment(await db.getUser(user.username), payment);
  res.status(201).json({ ok: true, payment_id: payment.payment_id, amount_vnd: payment.amount_vnd, days: payment.days, plan: payment.tier, method, pay: payInfo(),
    message: "Đã ghi nhận yêu cầu. Chuyển khoản đúng số tiền và nội dung, admin xác nhận xong là tài khoản được mở / gia hạn." });
}));

accountRouter.get("/api/vip/my-payments", asyncRoute(async (req, res) => {
  if (!await requireSession(req, res)) return;
  res.json({ payments: await db.paymentsFor(userOf(req)!.username) });
}));

accountRouter.get("/api/vip/payments", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  res.json(await db.payments(Number(req.query.page ?? 1), Number(req.query.per_page ?? 50)));
}));

accountRouter.post("/api/vip/update-status", asyncRoute(async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const paymentId = String(req.body?.payment_id ?? "").trim(), status = String(req.body?.status ?? "");
  if (!paymentId || !["pending", "confirmed", "rejected"].includes(status)) { res.status(400).json({ error: "Tham số không hợp lệ" }); return; }
  const ok = await db.updatePayment(paymentId, status, String(req.body?.note ?? "").slice(0, 500), actor(req));
  if (!ok) { res.status(404).json({ error: "Không tìm thấy giao dịch" }); return; }
  await db.log(actor(req), `payment:${status}`, paymentId);
  res.json({ ok });
}));
