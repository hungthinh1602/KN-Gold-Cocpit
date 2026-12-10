/**
 * Lưu trữ trên Cloudflare D1 (thay MongoDB): tài khoản, phiên đăng nhập, VIP, quyền, cấu hình,
 * bản sao Lệnh Live + bài phân tích AI.
 *
 * Chưa cấu hình D1 → dashboard vẫn chạy chế độ dev; đăng nhập/tài khoản báo "chưa có DB".
 *
 * Để giữ lượt đọc/ghi D1 thấp (gói Free giới hạn theo ngày):
 *   - phiên đăng nhập được nhớ trong RAM 30 giây,
 *   - Lệnh Live chỉ ghi những lệnh có thay đổi.
 */
import { randomBytes, scrypt, createHash, timingSafeEqual, type BinaryLike, type ScryptOptions } from "node:crypto";
import { d1, type Stmt } from "./d1.js";
import { SCHEMA } from "./schema.js";

const COOKIE = "kn_session";
const SESSION_CACHE_MS = 30_000;

export type Role = "admin" | "member" | "vip" | "ib";
export type Status = "active" | "pending" | "locked" | "banned";
export const STATUSES: Status[] = ["active", "pending", "locked", "banned"];
export const ROLES: Role[] = ["admin", "member", "vip", "ib"];

export interface Account {
  username: string;
  email: string | null;
  full_name: string;
  phone: string;
  avatar: string;
  password_hash: string | null;
  must_change_password: number;
  google_sub: string | null;
  role: Role;
  status: Status;
  lock_reason: string;
  source: string;
  vip_tier: string;
  vip_expiry: number | null;
  ib_exempt: number;
  ib_broker: string;
  ib_account: string;
  ib_staff: string;
  ib_last_trade: string;
  ib_checked_at: number | null;
  ib_check_json: string;
  claim_broker: string;
  claim_account: string;
  claim_note: string;
  claim_at: number | null;
  admin_note: string;
  approved_by: string;
  approved_at: number | null;
  last_login_at: number | null;
  extra: string;
  created_at: number;
  updated_at: number;
}

/** Phiên đăng nhập kèm trạng thái mới nhất của tài khoản. */
export interface Session {
  token: string;
  username: string;
  role: Role;
  status: Status;
  must_change_password: boolean;
  expires: number;
}

export interface PublicAccount {
  username: string; email: string | null; full_name: string; avatar: string; role: Role; status: Status; lock_reason: string;
  vip_tier: string; vip_expiry: number | null; has_password: boolean; must_change_password: boolean; google_linked: boolean;
  ib_broker: string; ib_account: string; claim_broker: string; claim_account: string; claim_at: number | null; source: string;
}

const now = () => Date.now() / 1000;

// ───────────────────────────── mật khẩu ─────────────────────────────

const scryptAsync = (pw: BinaryLike, salt: BinaryLike, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scrypt(pw, salt, len, opts, (e, key) => (e ? reject(e) : resolve(key))));
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await scryptAsync(password, salt, 32, SCRYPT);
  return `scrypt$${salt}$${key.toString("hex")}`;
}

/** Trả { ok, legacy } — legacy = mật khẩu kiểu cũ (salt:sha256 của bản Python/Mongo) → nên băm lại. */
export async function verifyPassword(password: string, stored: string | null): Promise<{ ok: boolean; legacy: boolean }> {
  if (!stored) return { ok: false, legacy: false };
  if (stored.startsWith("scrypt$")) {
    const [, salt, hex] = stored.split("$");
    if (!salt || !hex) return { ok: false, legacy: false };
    const want = Buffer.from(hex, "hex");
    const got = await scryptAsync(password, salt, want.length, SCRYPT);
    return { ok: got.length === want.length && timingSafeEqual(got, want), legacy: false };
  }
  const [salt, expected] = stored.split(":", 2);
  if (!salt || !expected) return { ok: false, legacy: false };
  const got = createHash("sha256").update(`${salt}|${password}`).digest();
  const want = Buffer.from(expected, "hex");
  return { ok: got.length === want.length && timingSafeEqual(got, want), legacy: true };
}

/** Mật khẩu tạm dễ đọc qua Telegram (không có 0/O, 1/l/I). */
export function tempPassword(len = 10): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(len);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

export function publicUser(u: Account): PublicAccount {
  return {
    username: u.username, email: u.email, full_name: u.full_name, avatar: u.avatar, role: u.role, status: u.status, lock_reason: u.lock_reason,
    vip_tier: u.vip_tier, vip_expiry: u.vip_expiry, has_password: Boolean(u.password_hash), must_change_password: Boolean(u.must_change_password),
    google_linked: Boolean(u.google_sub), ib_broker: u.ib_broker, ib_account: u.ib_account,
    claim_broker: u.claim_broker, claim_account: u.claim_account, claim_at: u.claim_at, source: u.source,
  };
}

/** Bỏ các cột nhạy cảm khi trả danh sách cho trang quản trị. */
function adminView(u: Account) {
  const { password_hash, google_sub, extra, ib_check_json, ...rest } = u;
  let ib_check: unknown = null;
  try { ib_check = ib_check_json ? JSON.parse(ib_check_json) : null; } catch { /* bỏ qua */ }
  let extraObj: unknown = {};
  try { extraObj = JSON.parse(extra || "{}"); } catch { /* bỏ qua */ }
  return { ...rest, has_password: Boolean(password_hash), google_linked: Boolean(google_sub), ib_check, extra: extraObj };
}

const normEmail = (e: unknown) => String(e ?? "").trim().toLowerCase();
export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/** Các cột admin được phép sửa trực tiếp. */
const EDITABLE = ["email", "full_name", "phone", "role", "status", "lock_reason", "vip_tier", "vip_expiry", "ib_exempt",
  "ib_broker", "ib_account", "ib_staff", "ib_last_trade", "admin_note", "avatar"] as const;
type Editable = (typeof EDITABLE)[number];

export interface ImportRow {
  email: string; full_name?: string; phone?: string; broker?: string; account?: string; staff?: string;
  vip_tier?: string; vip_expiry?: number | null; role?: string; status?: string; note?: string;
}

class Store {
  private schemaReady = false;
  private connecting?: Promise<void>;
  private lastError = "";
  private sessionCache = new Map<string, { s: Session | null; at: number }>();
  private orderHashes = new Map<string, string>();

  get configured() { return d1.configured; }
  get ready() { return this.schemaReady; }
  get error() { return this.lastError || (this.configured ? "Cloudflare D1 chưa kết nối" : "Chưa cấu hình Cloudflare D1 (D1_MODE)"); }

  /** Tạo bảng nếu chưa có. Lỗi thì ghi lại và thử lại ở lần gọi sau. */
  async connect(): Promise<void> {
    if (!this.configured || this.schemaReady) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      try {
        await d1.batch(SCHEMA.map((sql) => ({ sql })));
        this.schemaReady = true;
        this.lastError = "";
        console.log(`[d1] đã kết nối (${d1.mode})`);
      } catch (e) {
        this.lastError = e instanceof Error ? e.message : String(e);
        console.warn(`[d1] chưa kết nối được: ${this.lastError}`);
      }
    })().finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  private async need() {
    await this.connect();
    if (!this.schemaReady) throw new Error(this.error);
  }

  async ping() {
    try { await this.need(); await d1.first("SELECT 1 AS ok"); return { ok: true, mode: d1.mode }; }
    catch (e) { this.lastError = e instanceof Error ? e.message : String(e); return { ok: false, error: this.error }; }
  }

  async log(actor: string, action: string, target = "", detail = "") {
    try { await d1.run("INSERT INTO admin_log (ts, actor, action, target, detail) VALUES (?,?,?,?,?)", now(), actor, action, target, detail.slice(0, 1000)); }
    catch (e) { console.warn(`[d1] admin_log: ${(e as Error).message}`); }
  }
  async logs(limit = 100) {
    await this.need();
    return d1.all("SELECT * FROM admin_log ORDER BY ts DESC LIMIT ?", Math.min(500, Math.max(1, limit)));
  }

  // ───────────────────────────── Lệnh Live + AI ─────────────────────────────

  async ordersLoad(): Promise<Record<string, unknown>[]> {
    await this.need();
    const rows = await d1.all<{ id: string; data: string }>("SELECT id, data FROM orders ORDER BY recv_ts ASC");
    this.orderHashes.clear();
    const out: Record<string, unknown>[] = [];
    for (const r of rows) {
      try { out.push(JSON.parse(r.data)); this.orderHashes.set(r.id, r.data); } catch { /* bỏ dòng hỏng */ }
    }
    return out;
  }
  /** Chỉ ghi lệnh mới hoặc có thay đổi so với lần ghi trước. */
  async ordersSave(orders: Record<string, unknown>[]) {
    await this.need();
    const changed: { id: string; data: string; o: Record<string, unknown> }[] = [];
    for (const o of orders) {
      const id = String(o.id ?? "");
      if (!id) continue;
      const data = JSON.stringify(o);
      if (this.orderHashes.get(id) !== data) changed.push({ id, data, o });
    }
    for (let i = 0; i < changed.length; i += 50) {
      const chunk = changed.slice(i, i + 50);
      await d1.batch(chunk.map(({ id, data, o }) => ({
        sql: `INSERT INTO orders (id, recv_ts, state, result, test, data) VALUES (?,?,?,?,?,?)
              ON CONFLICT(id) DO UPDATE SET recv_ts=excluded.recv_ts, state=excluded.state, result=excluded.result, test=excluded.test, data=excluded.data`,
        params: [id, Number(o.recv_ts) || null, (o.state as string) ?? null, (o.result as string) ?? null, o.test ? 1 : 0, data],
      })));
      for (const c of chunk) this.orderHashes.set(c.id, c.data);
    }
  }
  async ordersDeleteTest() {
    await this.need();
    const ids = await d1.all<{ id: string }>("SELECT id FROM orders WHERE test = 1");
    for (const { id } of ids) this.orderHashes.delete(id);
    return d1.run("DELETE FROM orders WHERE test = 1");
  }
  async noteLoad(): Promise<Record<string, unknown> | null> {
    await this.need();
    const r = await d1.first<{ data: string }>("SELECT data FROM ai_notes WHERE key = 'latest'");
    try { return r ? JSON.parse(r.data) : null; } catch { return null; }
  }
  async noteSave(note: Record<string, unknown>) {
    await this.need();
    const data = JSON.stringify(note), ts = Number(note.ts) || now();
    await d1.batch([
      { sql: "INSERT INTO ai_notes (key, data, ts) VALUES ('latest', ?, ?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, ts=excluded.ts", params: [data, ts] },
      { sql: "INSERT INTO ai_notes_archive (ts, data) VALUES (?, ?)", params: [ts, data] },
    ]);
  }

  // ───────────────────────────── tài khoản ─────────────────────────────

  async getUser(username: string): Promise<Account | null> {
    await this.need();
    return d1.first<Account>("SELECT * FROM users WHERE username = ?", username.trim());
  }
  /** Tìm theo tên đăng nhập hoặc email (không phân biệt hoa thường). */
  async findUser(login: string): Promise<Account | null> {
    await this.need();
    const v = login.trim();
    if (!v) return null;
    return d1.first<Account>("SELECT * FROM users WHERE username = ? OR email = ? LIMIT 1", v, v.toLowerCase());
  }
  async findByEmail(email: string): Promise<Account | null> {
    await this.need();
    return d1.first<Account>("SELECT * FROM users WHERE email = ?", normEmail(email));
  }
  async findByGoogle(sub: string): Promise<Account | null> {
    await this.need();
    return d1.first<Account>("SELECT * FROM users WHERE google_sub = ?", sub);
  }

  /** Tên đăng nhập từ phần trước @ của email, thêm số nếu trùng. */
  async uniqueUsername(email: string): Promise<string> {
    let base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 24);
    if (base.length < 3) base = (base + "user").slice(0, 8);
    const taken = new Set((await d1.all<{ username: string }>(
      "SELECT username FROM users WHERE username = ? OR username LIKE ?", base, `${base}%`,
    )).map((r) => r.username.toLowerCase()));
    if (!taken.has(base)) return base;
    for (let i = 2; i < 10_000; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
    return `${base}${randomBytes(3).toString("hex")}`;
  }

  async createUser(fields: Partial<Account> & { email?: string | null }): Promise<Account> {
    await this.need();
    const t = now();
    const email = fields.email ? normEmail(fields.email) : null;
    const username = fields.username?.trim() || (email ? await this.uniqueUsername(email) : "");
    if (!username) throw new Error("Thiếu tên đăng nhập hoặc email");
    const row: Record<string, unknown> = {
      username, email, full_name: fields.full_name ?? (email ? email.split("@")[0] : username), phone: fields.phone ?? "",
      avatar: fields.avatar ?? "", password_hash: fields.password_hash ?? null, must_change_password: fields.must_change_password ?? 0,
      google_sub: fields.google_sub ?? null, role: fields.role ?? "member", status: fields.status ?? "pending", lock_reason: fields.lock_reason ?? "",
      source: fields.source ?? "register", vip_tier: fields.vip_tier ?? "free", vip_expiry: fields.vip_expiry ?? null, ib_exempt: fields.ib_exempt ?? 0,
      ib_broker: fields.ib_broker ?? "", ib_account: fields.ib_account ?? "", ib_staff: fields.ib_staff ?? "", ib_last_trade: fields.ib_last_trade ?? "",
      admin_note: fields.admin_note ?? "", approved_by: fields.approved_by ?? "", approved_at: fields.approved_at ?? null,
      last_login_at: fields.last_login_at ?? null, created_at: t, updated_at: t,
    };
    const cols = Object.keys(row);
    await d1.run(`INSERT INTO users (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`, ...Object.values(row));
    return (await this.getUser(username))!;
  }

  /** Cập nhật một số cột (tên cột lấy từ code, không lấy từ người dùng). */
  async patchUser(username: string, fields: Partial<Record<keyof Account, unknown>>): Promise<boolean> {
    await this.need();
    const entries = Object.entries(fields).filter(([k]) => k !== "username" && k !== "created_at");
    if (!entries.length) return false;
    const sets = entries.map(([k]) => `${k} = ?`).join(", ");
    const changes = await d1.run(`UPDATE users SET ${sets}, updated_at = ? WHERE username = ?`, ...entries.map(([, v]) => v), now(), username);
    this.forgetSessions(username);
    return changes > 0;
  }

  /** Đăng ký kiểu cũ (tên + mật khẩu) — chỉ khi ALLOW_PASSWORD_REGISTER=1. */
  async register(username: string, email: string, password: string, fullName: string) {
    await this.need();
    const emailNorm = normEmail(email);
    if (await d1.first("SELECT 1 FROM users WHERE username = ? OR email = ?", username.trim(), emailNorm)) return { ok: false as const, conflict: true };
    await this.createUser({ username: username.trim(), email: emailNorm, full_name: fullName || username, password_hash: await hashPassword(password), source: "register", status: "pending" });
    return { ok: true as const, conflict: false };
  }

  /** Đăng nhập bằng mật khẩu. Tài khoản pending/locked vẫn có phiên (để xem màn hình chờ), banned thì không. */
  async loginPassword(login: string, password: string) {
    await this.need();
    const user = await this.findUser(login);
    if (!user) return { ok: false as const, code: "wrong", error: "Tên đăng nhập/email hoặc mật khẩu không đúng" };
    if (!user.password_hash) return { ok: false as const, code: "no_password", error: "Tài khoản chưa có mật khẩu. Hãy đăng nhập bằng Google, hoặc liên hệ admin qua Telegram để được cấp mật khẩu." };
    const check = await verifyPassword(password, user.password_hash);
    if (!check.ok) return { ok: false as const, code: "wrong", error: "Tên đăng nhập/email hoặc mật khẩu không đúng" };
    if (user.status === "banned") return { ok: false as const, code: "banned", error: "Tài khoản đã bị khóa. Liên hệ admin qua Telegram." };
    if (check.legacy) await this.patchUser(user.username, { password_hash: await hashPassword(password) });
    return { ok: true as const, user };
  }

  async createSession(username: string, remember: boolean) {
    await this.need();
    const token = randomBytes(32).toString("hex");
    const ttl = (remember ? 30 * 24 : 24) * 3600;
    const t = now();
    await d1.batch([
      { sql: "INSERT INTO sessions (token, username, expires, created_at) VALUES (?,?,?,?)", params: [token, username, t + ttl, t] },
      { sql: "UPDATE users SET last_login_at = ? WHERE username = ?", params: [t, username] },
      { sql: "DELETE FROM sessions WHERE expires < ?", params: [t] },
    ]);
    return { token, ttl };
  }

  async session(token: string): Promise<Session | null> {
    if (!token || !this.configured) return null;
    const hit = this.sessionCache.get(token);
    if (hit && Date.now() - hit.at < SESSION_CACHE_MS && (!hit.s || hit.s.expires > now())) return hit.s;
    try { await this.need(); } catch { return null; }
    const row = await d1.first<{ username: string; role: Role; status: Status; must_change_password: number; expires: number }>(
      `SELECT s.username, u.role, u.status, u.must_change_password, s.expires
       FROM sessions s JOIN users u ON u.username = s.username WHERE s.token = ? AND s.expires > ?`, token, now());
    const s = row ? { token, username: row.username, role: row.role, status: row.status, must_change_password: Boolean(row.must_change_password), expires: row.expires } : null;
    if (this.sessionCache.size > 5000) this.sessionCache.clear();
    this.sessionCache.set(token, { s, at: Date.now() });
    return s;
  }
  /** Bỏ phiên đã nhớ trong RAM của 1 tài khoản (sau khi đổi quyền/trạng thái/mật khẩu). */
  forgetSessions(username: string) {
    const u = username.toLowerCase();
    for (const [k, v] of this.sessionCache) if (!v.s || v.s.username.toLowerCase() === u) this.sessionCache.delete(k);
  }
  async logout(token: string) {
    this.sessionCache.delete(token);
    if (token && this.configured) { await this.need(); await d1.run("DELETE FROM sessions WHERE token = ?", token); }
  }
  /** Đăng xuất mọi nơi (trừ phiên keepToken nếu có). */
  async logoutAll(username: string, keepToken = "") {
    await this.need();
    await d1.run("DELETE FROM sessions WHERE username = ? AND token <> ?", username, keepToken);
    this.forgetSessions(username);
  }

  async users(page = 1, perPage = 50, search = "", vip = "", status = "") {
    await this.need();
    page = Math.max(1, Math.floor(page) || 1); perPage = Math.min(200, Math.max(1, Math.floor(perPage) || 50));
    const where: string[] = [], params: unknown[] = [];
    const q = search.trim();
    if (q) { where.push("(username LIKE ? OR email LIKE ? OR full_name LIKE ? OR phone LIKE ? OR ib_account LIKE ? OR claim_account LIKE ?)"); params.push(...Array(6).fill(`%${q}%`)); }
    if (vip === "free") where.push("(vip_tier IS NULL OR vip_tier IN ('', 'free'))");
    else if (vip === "any_vip") where.push("vip_tier NOT IN ('', 'free')");
    else if (vip) { where.push("vip_tier = ?"); params.push(vip); }
    if (status === "expiring") { where.push("vip_expiry BETWEEN ? AND ?"); params.push(now(), now() + 7 * 86400); }
    else if (status === "no_password") where.push("password_hash IS NULL");
    else if (status) { where.push("status = ?"); params.push(status); }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const order = status === "pending" ? "COALESCE(claim_at, created_at) DESC" : "created_at DESC";
    const [count, rows] = await d1.batch([
      { sql: `SELECT COUNT(*) AS n FROM users ${w}`, params: params as Stmt["params"] },
      { sql: `SELECT * FROM users ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, params: [...params, perPage, (page - 1) * perPage] as Stmt["params"] },
    ]);
    return { users: (rows.results as unknown as Account[]).map(adminView), total: Number(count.results[0]?.n ?? 0), page, per_page: perPage };
  }

  /** Admin tạo/sửa tài khoản. Đặt mật khẩu qua đây = mật khẩu tạm (bắt đổi ở lần đăng nhập đầu). */
  async updateUser(data: Record<string, unknown>, actor = "admin") {
    await this.need();
    const username = String(data.username ?? "").trim();
    const fields: Partial<Record<keyof Account, unknown>> = {};
    for (const k of EDITABLE) if (k in data) fields[k as Editable] = data[k];
    if ("email" in fields) fields.email = fields.email ? normEmail(fields.email) : null;
    if ("role" in fields && !ROLES.includes(fields.role as Role)) throw new Error("Vai trò không hợp lệ");
    if ("status" in fields && !STATUSES.includes(fields.status as Status)) throw new Error("Trạng thái không hợp lệ");
    if ("vip_expiry" in fields) fields.vip_expiry = fields.vip_expiry === "" || fields.vip_expiry == null ? null : Number(fields.vip_expiry);
    if ("ib_exempt" in fields) fields.ib_exempt = fields.ib_exempt ? 1 : 0;
    if (typeof data.password === "string" && data.password) { fields.password_hash = await hashPassword(data.password); fields.must_change_password = 1; }
    const current = username ? await this.getUser(username) : (fields.email ? await this.findByEmail(String(fields.email)) : null);
    if (current) {
      if (fields.status === "active" && current.status !== "active") { fields.approved_by = actor; fields.approved_at = now(); fields.lock_reason = ""; }
      await this.patchUser(current.username, fields);
      if (fields.status && fields.status !== "active") await this.logoutAll(current.username);
      return current.username;
    }
    const created = await this.createUser({ ...(fields as Partial<Account>), username: username || undefined, source: "admin", status: (fields.status as Status) ?? "active", approved_by: actor, approved_at: now() });
    return created.username;
  }

  async updateStatus(username: string, status: Status, reason = "", actor = "admin") {
    await this.need();
    const extra: Partial<Record<keyof Account, unknown>> = status === "active"
      ? { lock_reason: "", approved_by: actor, approved_at: now() }
      : { lock_reason: reason };
    const ok = await this.patchUser(username, { status, ...extra });
    if (ok && status === "banned") await this.logoutAll(username);
    return ok;
  }
  async deleteUser(username: string) {
    await this.need();
    await d1.batch([
      { sql: "DELETE FROM users WHERE username = ?", params: [username] },
      { sql: "DELETE FROM sessions WHERE username = ?", params: [username] },
      { sql: "DELETE FROM permissions WHERE username = ?", params: [username] },
    ]);
    this.forgetSessions(username);
  }

  /** Admin cấp mật khẩu tạm → trả mật khẩu (chỉ hiện 1 lần), đăng xuất mọi nơi. */
  async setTempPassword(username: string) {
    await this.need();
    const pw = tempPassword();
    const ok = await this.patchUser(username, { password_hash: await hashPassword(pw), must_change_password: 1 });
    if (!ok) return null;
    await this.logoutAll(username);
    return pw;
  }

  /** Người dùng đổi / đặt mật khẩu. Cần mật khẩu hiện tại nếu đã có mật khẩu và không phải mật khẩu tạm. */
  async changePassword(username: string, current: string, next: string, keepToken: string) {
    await this.need();
    const user = await this.getUser(username);
    if (!user) return { ok: false as const, error: "Không tìm thấy tài khoản" };
    if (user.password_hash && !user.must_change_password) {
      if (!(await verifyPassword(current, user.password_hash)).ok) return { ok: false as const, error: "Mật khẩu hiện tại không đúng" };
    }
    if (user.password_hash && (await verifyPassword(next, user.password_hash)).ok) return { ok: false as const, error: "Mật khẩu mới phải khác mật khẩu cũ" };
    await this.patchUser(username, { password_hash: await hashPassword(next), must_change_password: 0 });
    await this.logoutAll(username, keepToken);
    return { ok: true as const };
  }

  /**
   * Nhập hàng loạt tài khoản đã xác minh (không mật khẩu). Trùng email → chỉ bổ sung các ô đang trống,
   * và mở lại tài khoản đang pending. Trả số dòng thêm / cập nhật / bỏ qua.
   */
  async importUsers(rows: ImportRow[], actor = "admin") {
    await this.need();
    const result = { added: 0, updated: 0, skipped: 0, errors: [] as string[] };
    const seen = new Set<string>();
    const clean: ImportRow[] = [];
    const taken = new Set((await d1.all<{ username: string }>("SELECT username FROM users")).map((r) => r.username.toLowerCase()));
    const pickName = (email: string) => {
      let base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 24);
      if (base.length < 3) base = (base + "user").slice(0, 8);
      let name = base;
      for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
      taken.add(name);
      return name;
    };
    for (const [i, r] of rows.entries()) {
      const email = normEmail(r.email);
      if (!isEmail(email)) { result.skipped++; if (result.errors.length < 20) result.errors.push(`Dòng ${i + 1}: email không hợp lệ "${String(r.email ?? "").slice(0, 60)}"`); continue; }
      if (seen.has(email)) { result.skipped++; continue; }
      seen.add(email);
      clean.push({ ...r, email });
    }
    for (let i = 0; i < clean.length; i += 40) {
      const chunk = clean.slice(i, i + 40);
      const marks = chunk.map(() => "?").join(",");
      const existing = new Map((await d1.all<Account>(`SELECT * FROM users WHERE email IN (${marks})`, ...chunk.map((r) => r.email)))
        .map((u) => [String(u.email).toLowerCase(), u]));
      const stmts: Stmt[] = [];
      const t = now();
      for (const r of chunk) {
        const ex = existing.get(r.email);
        const status = STATUSES.includes(r.status as Status) ? (r.status as Status) : "active";
        const role = ROLES.includes(r.role as Role) ? (r.role as Role) : null;
        if (ex) {
          stmts.push({
            sql: `UPDATE users SET
              full_name = CASE WHEN full_name = '' OR full_name = ? THEN COALESCE(NULLIF(?, ''), full_name) ELSE full_name END,
              phone = CASE WHEN phone = '' THEN ? ELSE phone END,
              ib_broker = CASE WHEN ib_broker = '' THEN ? ELSE ib_broker END,
              ib_account = CASE WHEN ib_account = '' THEN ? ELSE ib_account END,
              ib_staff = CASE WHEN ib_staff = '' THEN ? ELSE ib_staff END,
              status = CASE WHEN status = 'pending' THEN ? ELSE status END,
              approved_by = CASE WHEN status = 'pending' THEN ? ELSE approved_by END,
              approved_at = CASE WHEN status = 'pending' THEN ? ELSE approved_at END,
              updated_at = ? WHERE username = ?`,
            params: [r.email.split("@")[0], r.full_name ?? "", r.phone ?? "", r.broker ?? "", r.account ?? "", r.staff ?? "", status, `import:${actor}`, t, t, ex.username],
          });
          result.updated++;
        } else {
          const username = pickName(r.email);
          stmts.push({
            sql: `INSERT INTO users (username, email, full_name, phone, role, status, source, vip_tier, vip_expiry, ib_broker, ib_account, ib_staff, admin_note, approved_by, approved_at, created_at, updated_at)
                  VALUES (?,?,?,?,?,?,'import',?,?,?,?,?,?,?,?,?,?)`,
            params: [username, r.email, r.full_name || r.email.split("@")[0], r.phone ?? "", role ?? "member", status, r.vip_tier || "free",
              r.vip_expiry ?? null, r.broker ?? "", r.account ?? "", r.staff ?? "", r.note ?? "", `import:${actor}`, t, t, t],
          });
          result.added++;
        }
      }
      await d1.batch(stmts);
    }
    this.sessionCache.clear();
    return result;
  }

  /** Khách cần kiểm tra lại (chế độ API): đang active, không phải admin, không được miễn, lâu chưa kiểm tra. */
  async usersForRecheck(olderThan: number, limit = 50) {
    await this.need();
    return d1.all<Account>(
      `SELECT * FROM users WHERE status = 'active' AND role <> 'admin' AND ib_exempt = 0 AND email IS NOT NULL
       AND (ib_checked_at IS NULL OR ib_checked_at < ?) ORDER BY COALESCE(ib_checked_at, 0) ASC LIMIT ?`, olderThan, limit);
  }

  // ───────────────────────────── VIP ─────────────────────────────

  async submitPayment(username: string, plan: string, method: string, txHash: string) {
    await this.need();
    const plans: Record<string, { days: number; amount: number }> = { starter: { days: 30, amount: 1200000 }, pro: { days: 90, amount: 2880000 }, lifetime: { days: 3650, amount: 9990000 } };
    const normalized = ({ "starter": "starter", "buồng lái 1 tháng (starter)": "starter", "pro trader": "pro", "buồng lái 3 tháng (pro trader)": "pro", "lifetime vip": "lifetime", "lifetime vip (trọn đời pro)": "lifetime" } as Record<string, string>)[plan.trim().toLowerCase()] ?? plan.trim().toLowerCase();
    const tier = plans[normalized];
    if (!tier) throw new Error("Gói VIP không hợp lệ");
    if (!["vietqr", "TRC20", "BEP20"].includes(method)) throw new Error("Phương thức thanh toán không hợp lệ");
    const doc = { payment_id: `KN${String(Math.floor(now()) % 1_000_000).padStart(6, "0")}-${randomBytes(3).toString("hex").toUpperCase()}`, username, plan: normalized, tier: normalized, days: tier.days, amount_vnd: tier.amount, method, tx_hash: txHash.slice(0, 128), status: "pending", created_at: now() };
    await d1.run("INSERT INTO vip_payments (payment_id, username, plan, tier, days, amount_vnd, method, tx_hash, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      doc.payment_id, doc.username, doc.plan, doc.tier, doc.days, doc.amount_vnd, doc.method, doc.tx_hash, doc.status, doc.created_at);
    return doc;
  }
  async paymentsFor(username: string) {
    await this.need();
    return d1.all("SELECT * FROM vip_payments WHERE username = ? ORDER BY created_at DESC", username);
  }
  async payments(page = 1, perPage = 50) {
    await this.need();
    page = Math.max(1, Math.floor(page) || 1); perPage = Math.min(100, Math.max(1, Math.floor(perPage) || 50));
    const [count, rows] = await d1.batch([
      { sql: "SELECT COUNT(*) AS n FROM vip_payments" },
      { sql: "SELECT * FROM vip_payments ORDER BY created_at DESC LIMIT ? OFFSET ?", params: [perPage, (page - 1) * perPage] },
    ]);
    return { payments: rows.results, total: Number(count.results[0]?.n ?? 0), page, per_page: perPage };
  }
  async updatePayment(paymentId: string, status: string, note = "") {
    await this.need();
    const payment = await d1.first<{ username: string; status: string; days: number; plan: string }>("SELECT * FROM vip_payments WHERE payment_id = ?", paymentId);
    if (!payment) return false;
    await d1.run("UPDATE vip_payments SET status = ?, admin_note = ?, updated_at = ? WHERE payment_id = ?", status, note, now(), paymentId);
    if (status === "confirmed" && payment.status !== "confirmed" && payment.username !== "legacy") {
      const user = await this.getUser(payment.username);
      if (user) {
        const days = Number(payment.days) || 30;
        const base = Math.max(now(), Number(user.vip_expiry) || 0);
        await this.patchUser(user.username, { role: user.role === "admin" ? "admin" : "vip", vip_tier: String(payment.plan || "vip"), vip_expiry: days >= 3650 ? null : base + days * 86400 });
      }
    }
    return true;
  }

  // ───────────────────────────── quyền + cấu hình ─────────────────────────────

  private async kvGet(table: string, keyCol: string, key: string) {
    const r = await d1.first<{ data: string }>(`SELECT data FROM ${table} WHERE ${keyCol} = ?`, key);
    try { return r ? JSON.parse(r.data) as Record<string, unknown> : null; } catch { return null; }
  }
  private async kvList(table: string, keyCol: string) {
    const rows = await d1.all<Record<string, unknown> & { data: string }>(`SELECT * FROM ${table} ORDER BY ${keyCol}`);
    return rows.map(({ data, ...rest }) => { let d: Record<string, unknown> = {}; try { d = JSON.parse(data); } catch { /* */ } return { ...d, ...rest }; });
  }

  async permissionGet(username: string) {
    await this.need();
    return { ...(await this.kvGet("permissions", "username", username) ?? {}), username };
  }
  async permissionSet(username: string, permissions: Record<string, unknown>) {
    await this.need();
    await d1.run("INSERT INTO permissions (username, data, updated_at) VALUES (?,?,?) ON CONFLICT(username) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
      username, JSON.stringify(permissions), now());
  }
  async permissionList() { await this.need(); return this.kvList("permissions", "username"); }
  async webhookConfigs() { await this.need(); return this.kvList("webhook_configs", "name"); }
  async saveWebhookConfig(name: string, data: Record<string, unknown>) {
    await this.need();
    const { name: _n, updated_at: _u, ...fields } = data;
    await d1.run("INSERT INTO webhook_configs (name, data, updated_at) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
      name, JSON.stringify(fields), now());
  }
  async ibConfigs() { await this.need(); return this.kvList("ib_configs", "ib_code"); }
  async saveIbConfig(data: Record<string, unknown>) {
    await this.need();
    const ibCode = String(data.ib_code ?? "").trim();
    if (!ibCode) throw new Error("Thiếu ib_code");
    const { ib_code: _c, created_at: _a, updated_at: _u, ...fields } = data;
    const t = now();
    await d1.run("INSERT INTO ib_configs (ib_code, data, created_at, updated_at) VALUES (?,?,?,?) ON CONFLICT(ib_code) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
      ibCode, JSON.stringify(fields), t, t);
  }

  async stats() {
    await this.need();
    const r = await d1.first<Record<string, number>>(`SELECT
      (SELECT COUNT(*) FROM orders) AS orders_total,
      (SELECT COUNT(*) FROM orders WHERE state IN ('pending','open')) AS orders_open,
      (SELECT COUNT(*) FROM orders WHERE result = 'win') AS orders_win,
      (SELECT COUNT(*) FROM orders WHERE result = 'loss') AS orders_loss,
      (SELECT COUNT(*) FROM users) AS users_total,
      (SELECT COUNT(*) FROM users WHERE status = 'active') AS users_active,
      (SELECT COUNT(*) FROM users WHERE status = 'pending') AS users_pending,
      (SELECT COUNT(*) FROM users WHERE status = 'locked') AS users_locked,
      (SELECT COUNT(*) FROM users WHERE role = 'vip') AS users_vip,
      (SELECT COUNT(*) FROM users WHERE status = 'banned') AS users_banned,
      (SELECT COUNT(*) FROM users WHERE password_hash IS NULL) AS users_no_password,
      (SELECT COUNT(*) FROM vip_payments) AS vip_payments,
      (SELECT COUNT(*) FROM vip_payments WHERE status = 'pending') AS vip_pending`);
    return r ?? {};
  }
}

export const db = new Store();
export const sessionCookie = COOKIE;
