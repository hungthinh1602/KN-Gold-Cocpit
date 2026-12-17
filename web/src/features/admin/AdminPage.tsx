import { useEffect, useMemo, useState } from "react";
import { useT } from "../../i18n/lang";
import { parseImport, type ImportRow } from "./csv";
import { KIND_LABEL } from "../account/AccountPage";

type User = {
  username: string; email: string | null; full_name?: string; avatar?: string; phone?: string; role: string; status: string; lock_reason?: string;
  source?: string; vip_tier?: string; vip_expiry?: number | null; has_password: boolean; google_linked: boolean; ib_exempt?: number;
  ib_broker?: string; ib_account?: string; ib_staff?: string; ib_last_trade?: string; claim_broker?: string; claim_account?: string; claim_note?: string;
  claim_at?: number | null; created_at: number; last_login_at?: number | null; check_link?: string;
  access_kind?: string; access_until?: number | null; access_ok?: boolean; days_left?: number | null; renew_requested_at?: number | null;
};
type Plan = { code: string; name: string; days: number; price_vnd: number; active: number; sort: number };
type Grant = { id: number; kind: string; days: number; from_ts: number; until_ts: number; source: string; note: string; created_at: number };
type Payment = { payment_id: string; username: string; plan: string; amount_vnd: number; method: string; status: string; created_at: number };
type Log = { id: number; ts: number; actor: string; action: string; target: string; detail: string };
type Stats = Record<string, number>;
type Tab = "pending" | "access" | "users" | "import" | "mt5" | "payments" | "plans" | "logs";

async function get<T>(url: string): Promise<T> { const r = await fetch(url, { credentials: "same-origin" }); const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "Không tải được dữ liệu"); return d; }
async function post<T = Record<string, unknown>>(url: string, data: unknown): Promise<T> { const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(data) }); const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "Không lưu được"); return d; }
const money = (n: number) => new Intl.NumberFormat("vi-VN").format(n) + " ₫";
const date = (n?: number | null) => (n ? new Date(n * 1000).toLocaleString("vi-VN") : "—");
const BROKERS = ["GTC", "Exness", "Vantage", "VT Markets", "HFM"];
const day = (n?: number | null) => (n ? new Date(n * 1000).toLocaleDateString("vi-VN") : "—");

function KindTag({ k }: { k?: string }) {
  const t = useT();
  const key = k ?? "";
  return <span className={`kind kind-${key || "none"}`}>{t(...(KIND_LABEL[key] ?? [key, key]))}</span>;
}
/** "12/01/2027 · còn 5 ngày" với màu theo mức. */
function Left({ u }: { u: User }) {
  const t = useT();
  if (u.role === "admin" || u.access_kind === "staff") return <span className="left-ok">{t("Không giới hạn", "Unlimited")}</span>;
  if (!u.access_until) return <span className="left-bad">{t("Chưa cấp", "Not granted")}</span>;
  const d = u.days_left ?? 0;
  const cls = !u.access_ok ? "left-bad" : d <= 7 ? "left-warn" : "left-ok";
  return <span className={cls}>{day(u.access_until)} · {u.access_ok ? t(`còn ${d} ngày`, `${d}d left`) : t("đã hết hạn", "expired")}</span>;
}

const STATUS_LABEL: Record<string, [string, string]> = { active: ["Hoạt động", "Active"], pending: ["Chờ duyệt", "Pending"], locked: ["Đã khóa", "Locked"], banned: ["Cấm", "Banned"] };

function Who({ u }: { u: User }) {
  return <div className="who-cell">{u.avatar ? <img src={u.avatar} alt="" referrerPolicy="no-referrer" /> : <span className="dot-av">{(u.full_name || u.username).slice(0, 1).toUpperCase()}</span>}<div><b>{u.full_name || u.username}</b><small>{u.email ?? u.username}</small></div></div>;
}

function PendingRow({ u, onDone, onError }: { u: User; onDone: () => void; onError: (m: string) => void }) {
  const t = useT();
  const [broker, setBroker] = useState(u.claim_broker || "");
  const [account, setAccount] = useState(u.claim_account || "");
  const outside = (u.claim_note ?? "").startsWith("[Khách ngoài]");
  const [kind, setKind] = useState<"ib" | "manual">(outside ? "manual" : "ib");
  const [days, setDays] = useState(30);
  async function approve() {
    try { await post("/api/admin/users/approve", { username: u.username, ib_broker: broker, ib_account: account, kind, days }); onDone(); } catch (e) { onError((e as Error).message); }
  }
  async function reject() {
    const reason = window.prompt(t("Lý do từ chối (khách sẽ thấy):", "Reason (shown to the customer):"), t("Chưa tìm thấy tài khoản sàn thuộc hệ thống KN", "No broker account found under KN"));
    if (reason === null) return;
    try { await post("/api/admin/users/reject", { username: u.username, reason }); onDone(); } catch (e) { onError((e as Error).message); }
  }
  return <tr>
    <td><Who u={u} /></td>
    <td>{outside && <b className="left-warn">{t("Khách ngoài", "Outside guest")}</b>}{u.phone && <div>📞 {u.phone}</div>}{u.claim_broker || u.claim_account ? <>{u.claim_broker || "?"} · {u.claim_account || "?"}</> : outside ? null : <span className="dim">—</span>}{u.claim_note && <small style={{ whiteSpace: "normal" }}>📝 {u.claim_note}</small>}</td>
    <td>{date(u.claim_at || u.created_at)}<small>{u.source}</small></td>
    <td><div className="approve-form">
      <select value={broker} onChange={(e) => setBroker(e.target.value)}><option value="">{t("Sàn", "Broker")}</option>{BROKERS.map((b) => <option key={b}>{b}</option>)}</select>
      <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder={t("Số TK", "Account")} />
    </div><div className="approve-form">
      <select value={kind} onChange={(e) => setKind(e.target.value as "ib" | "manual")}><option value="ib">{t("Khách IB", "IB client")}</option><option value="manual">{t("Khách ngoài", "Guest")}</option></select>
      <input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 70 }} title={t("Số ngày", "Days")} />
    </div></td>
    <td><div className="row-actions">
      {u.check_link && <a className="btn-link" href={u.check_link} target="_blank" rel="noopener">🔎 Check link</a>}
      <button onClick={() => void approve()}>✅ {t("Duyệt", "Approve")}</button>
      <button className="danger" onClick={() => void reject()}>✕ {t("Từ chối", "Reject")}</button>
    </div></td>
  </tr>;
}

function ImportTab({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ added: number; updated: number; skipped: number; errors: string[] } | null>(null);
  const [error, setError] = useState("");
  const parsed = useMemo(() => parseImport(text), [text]);
  async function onFile(f: File | undefined) { if (f) setText(await f.text()); }
  async function run() {
    if (!parsed.rows.length) return;
    if (!window.confirm(t(`Nhập ${parsed.rows.length} tài khoản? Email đã có sẽ chỉ được bổ sung thông tin còn trống.`, `Import ${parsed.rows.length} accounts? Existing emails only get empty fields filled.`))) return;
    setBusy(true); setError(""); setResult(null);
    const total = { added: 0, updated: 0, skipped: 0, errors: [] as string[] };
    try {
      for (let i = 0; i < parsed.rows.length; i += 1000) {
        const r = await post<typeof total>("/api/admin/import", { rows: parsed.rows.slice(i, i + 1000) as ImportRow[] });
        total.added += r.added; total.updated += r.updated; total.skipped += r.skipped; total.errors.push(...r.errors);
        setResult({ ...total });
      }
      onDone();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  return <div className="import-tab">
    <p className="hint">{t("Dán từ Excel / Google Sheets (có dòng tiêu đề) hoặc chọn file .csv. Cột nhận được: Email (bắt buộc), Họ tên, SĐT, Sàn, Số TK, Nhân viên, VIP, Hết hạn (dd/mm/yyyy), Ghi chú. Tài khoản nhập vào được mở ngay, chưa có mật khẩu — khách đăng nhập bằng Google, hoặc admin cấp mật khẩu tạm.", "Paste from Excel / Google Sheets (with a header row) or pick a .csv file. Columns: Email (required), Name, Phone, Broker, Account, Staff, VIP, Expiry (dd/mm/yyyy), Note. Imported accounts are active without a password — customers sign in with Google, or an admin issues a temporary password.")}</p>
    <div className="import-actions"><input type="file" accept=".csv,.txt,.tsv" onChange={(e) => void onFile(e.target.files?.[0])} /></div>
    <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={"Email,Họ tên,Sàn,Số TK\nkhach1@gmail.com,Nguyễn Văn A,Vantage,123456"} rows={10} />
    <p className="hint">{t("Đọc được", "Parsed")}: <b>{parsed.rows.length}</b> {t("dòng hợp lệ", "valid rows")}{parsed.ignored ? ` · ${parsed.ignored} ${t("dòng bỏ qua (không có email)", "ignored (no email)")}` : ""}{parsed.columns.length ? ` · ${t("cột", "columns")}: ${parsed.columns.join(", ")}` : ""}</p>
    {parsed.rows.length > 0 && <div className="table-wrap"><table><thead><tr><th>Email</th><th>{t("Họ tên", "Name")}</th><th>{t("Sàn", "Broker")}</th><th>{t("Số TK", "Account")}</th></tr></thead><tbody>{parsed.rows.slice(0, 5).map((r, i) => <tr key={i}><td>{r.email}</td><td>{r.full_name}</td><td>{r.broker}</td><td>{r.account}</td></tr>)}</tbody></table></div>}
    <button className="primary-btn" disabled={busy || !parsed.rows.length} onClick={() => void run()}>{busy ? t("Đang nhập…", "Importing…") : t(`Nhập ${parsed.rows.length} tài khoản`, `Import ${parsed.rows.length} accounts`)}</button>
    {result && <p className="account-msg">{t("Thêm mới", "Added")} {result.added} · {t("cập nhật", "updated")} {result.updated} · {t("bỏ qua", "skipped")} {result.skipped}</p>}
    {result?.errors.length ? <ul className="err-list">{result.errors.map((e, i) => <li key={i}>{e}</li>)}</ul> : null}
    {error && <p className="err">{error}</p>}
  </div>;
}

function AccessTab({ initial, onError, payOn }: { initial: string; onError: (m: string) => void; payOn: boolean }) {
  const t = useT();
  const [filter, setFilter] = useState(initial || "expiring");
  const [kind, setKind] = useState("");
  const [rows, setRows] = useState<User[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [history, setHistory] = useState<{ u: User; grants: Grant[] } | null>(null);
  async function load() {
    try {
      const status = filter === "all" ? "active" : filter;
      const r = await get<{ users: User[] }>(`/api/users?per_page=200&status=${status}&kind=${encodeURIComponent(kind)}`);
      setRows(r.users.filter((u) => u.role !== "admin" && u.access_kind !== "staff")); setSel(new Set());
    } catch (e) { onError((e as Error).message); }
  }
  useEffect(() => { void load(); }, [filter, kind]);
  async function grant(names: string[]) {
    if (!names.length) return;
    if (!window.confirm(t(`Gia hạn ${days} ngày cho ${names.length} khách?`, `Extend ${names.length} account(s) by ${days} days?`))) return;
    setBusy(true); setMsg("");
    try { const r = await post<{ renewed: number }>("/api/admin/access/grant", { usernames: names, days }); setMsg(t(`Đã gia hạn ${r.renewed} khách.`, `Extended ${r.renewed} account(s).`)); await load(); }
    catch (e) { onError((e as Error).message); }
    setBusy(false);
  }
  async function revoke(u: User) {
    if (!window.confirm(t(`Cho ${u.email ?? u.username} hết hạn ngay?`, `Expire ${u.email ?? u.username} now?`))) return;
    try { await post("/api/admin/access/set", { username: u.username, kind: u.access_kind || "ib", until: Math.floor(Date.now() / 1000) - 1, note: "Admin cho hết hạn" }); await load(); }
    catch (e) { onError((e as Error).message); }
  }
  async function changeKind(u: User, k: string) {
    try { await post("/api/admin/access/set", { username: u.username, kind: k, until: u.access_until ?? null, note: "Đổi loại khách" }); await load(); }
    catch (e) { onError((e as Error).message); }
  }
  async function logoutAll(u: User) {
    if (!window.confirm(t(`Đăng xuất ${u.email ?? u.username} khỏi mọi thiết bị?`, `Sign ${u.email ?? u.username} out everywhere?`))) return;
    try { await post("/api/admin/users/logout-all", { username: u.username }); setMsg(t("Đã đăng xuất mọi thiết bị.", "Signed out everywhere.")); }
    catch (e) { onError((e as Error).message); }
  }
  async function showHistory(u: User) {
    try { setHistory({ u, grants: (await get<{ grants: Grant[] }>(`/api/admin/access/history?username=${encodeURIComponent(u.username)}`)).grants }); }
    catch (e) { onError((e as Error).message); }
  }
  const all = rows.length > 0 && sel.size === rows.length;
  const toggle = (name: string) => setSel((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  return <div>
    <div className="access-tools">
      <select value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="expiring">{t("Sắp hết hạn (≤7 ngày)", "Expiring (≤7 days)")}</option>
        <option value="expired">{t("Đã hết hạn", "Expired")}</option>
        <option value="renew">{t("Đang xin gia hạn", "Renewal requests")}</option>
        <option value="all">{t("Tất cả khách đang mở", "All active")}</option>
      </select>
      <select value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="">{t("Mọi loại khách", "All types")}</option><option value="ib">{t("Khách IB", "IB clients")}</option><option value="manual">{t("Khách ngoài", "Guests")}</option>{payOn && <option value="paid">{t("Mua gói", "Paid")}</option>}
      </select>
      <span className="hint">{t("Gia hạn thêm", "Extend by")}</span>
      <input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 70 }} />
      <span className="hint">{t("ngày", "days")}</span>
      <button disabled={busy || !sel.size} onClick={() => void grant([...sel])}>{t(`Gia hạn ${sel.size} khách đã chọn`, `Extend ${sel.size} selected`)}</button>
    </div>
    {msg && <p className="account-msg">{msg}</p>}
    {history && <div className="temp-box"><b>{t("Lịch sử hạn dùng", "Access history")} · {history.u.email ?? history.u.username}</b>
      <div className="table-wrap"><table><thead><tr><th>{t("Lúc", "When")}</th><th>{t("Loại", "Type")}</th><th>{t("Số ngày", "Days")}</th><th>{t("Hạn mới", "New expiry")}</th><th>{t("Nguồn", "Source")}</th><th>{t("Ghi chú", "Note")}</th></tr></thead>
      <tbody>{history.grants.map((g) => <tr key={g.id}><td>{date(g.created_at)}</td><td><KindTag k={g.kind} /></td><td>{g.days}</td><td>{day(g.until_ts)}</td><td>{g.source}</td><td>{g.note}</td></tr>)}</tbody></table></div>
      <div className="row-actions"><button className="danger" onClick={() => setHistory(null)}>{t("Đóng", "Close")}</button></div></div>}
    <div className="table-wrap"><table><thead><tr><th><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map((u) => u.username)))} /></th><th>{t("Khách", "Customer")}</th><th>{t("Loại", "Type")}</th><th>{t("Hạn dùng", "Access")}</th><th>{t("Sàn / GD cuối", "Broker / last trade")}</th><th>{t("Thao tác", "Actions")}</th></tr></thead>
    <tbody>{rows.map((u) => <tr key={u.username}>
      <td><input type="checkbox" checked={sel.has(u.username)} onChange={() => toggle(u.username)} /></td>
      <td><Who u={u} />{u.renew_requested_at && <small>🔁 {t("Xin gia hạn", "Asked to renew")} {date(u.renew_requested_at)}</small>}</td>
      <td><select value={u.access_kind ?? ""} onChange={(e) => void changeKind(u, e.target.value)}><option value="ib">{t("Khách IB", "IB client")}</option><option value="manual">{t("Khách ngoài", "Guest")}</option>{(payOn || u.access_kind === "paid") && <option value="paid">{t("Mua gói", "Paid")}</option>}{!u.access_kind && <option value="">—</option>}</select></td>
      <td><Left u={u} /></td>
      <td>{u.ib_broker ? `${u.ib_broker} · ${u.ib_account || "?"}` : "—"}{u.ib_last_trade && <small>{t("GD cuối", "Last trade")} {u.ib_last_trade}</small>}</td>
      <td><div className="row-actions">
        <button onClick={() => void grant([u.username])}>+{days} {t("ngày", "d")}</button>
        <button onClick={() => void showHistory(u)}>{t("Lịch sử", "History")}</button>
        <button onClick={() => void logoutAll(u)}>{t("Đăng xuất TB", "Sign out")}</button>
        {u.access_ok && <button className="danger" onClick={() => void revoke(u)}>{t("Cho hết hạn", "Expire")}</button>}
      </div></td>
    </tr>)}</tbody></table>{rows.length === 0 && <p className="empty-state">{t("Không có khách nào.", "Nobody here.")}</p>}</div>
  </div>;
}

type Feed = {
  enabled: boolean; chat_id: string; has_token: boolean; own_token: boolean; running: boolean; last_poll: number | null; last_error: string;
  received: number; accepted: number; chats: { id: string; title: string }[];
  recent: { ts: number; chat_title: string; ok: boolean; note: string; text: string }[];
};
type TestResult = { ok: boolean; error?: string; added?: string; signal?: { symbol: string; side: string; kind: string; entry: number; entry2: number | null; sl: number; tps: number[]; seq: string; day: string } };

/** Kết nối MT5: đọc tín hiệu lệnh từ kênh Telegram (EA MT5 bắn vào kênh) rồi đưa lên Lệnh Live. */
function Mt5Tab({ onError }: { onError: (m: string) => void }) {
  const t = useT();
  const [f, setF] = useState<Feed | null>(null);
  const [token, setToken] = useState(""); const [chat, setChat] = useState("");
  const [bot, setBot] = useState<{ username: string; webhook: string } | null>(null);
  const [msg, setMsg] = useState("");
  const [sample, setSample] = useState("XAUUSD SELL LIMIT\nEntry vùng: 3694.00\nSL 3709.00\nTP 3664.00\n2026.12.17 - #11");
  const [test, setTest] = useState<TestResult | null>(null);
  async function load() {
    try { const d = await get<Feed>("/api/admin/mt5-feed"); setF(d); setChat((c) => c || d.chat_id); }
    catch (e) { onError((e as Error).message); }
  }
  useEffect(() => { void load(); const id = setInterval(() => void load(), 5000); return () => clearInterval(id); }, []);
  async function save(body: Record<string, unknown>, ok: string) {
    setMsg("");
    try {
      const d = await post<{ bot?: { username: string; webhook: string } | null }>("/api/admin/mt5-feed", body);
      if (d.bot) setBot(d.bot);
      setToken(""); setMsg(ok); await load();
    } catch (e) { onError((e as Error).message); }
  }
  async function run(add: boolean) {
    try { setTest(await post<TestResult>("/api/admin/mt5-feed/test", { text: sample, add })); } catch (e) { onError((e as Error).message); }
  }
  if (!f) return <p className="hint">…</p>;
  const ready = f.has_token && f.chat_id;
  const status = !f.enabled ? t("Đang tắt", "Off") : f.last_error ? t("Lỗi", "Error") : f.running && f.last_poll && Date.now() / 1000 - f.last_poll < 90 ? t("Đang nghe kênh", "Listening") : t("Đang khởi động…", "Starting…");
  return <div className="mt5-tab">
    <p className="hint">{t("EA / bot MT5 của anh đang bắn lệnh vào kênh Telegram. Bot của web được thêm làm quản trị viên của kênh sẽ đọc các tin đó và đưa lên tab Lệnh Live, rồi theo dõi Entry / SL / TP bằng giá MT5 trên máy chủ.", "Your MT5 EA posts signals to a Telegram channel. The web's bot, added as a channel admin, reads those posts and adds them to Live Orders, tracking Entry / SL / TP with the server's MT5 prices.")}</p>
    <div className="stat-grid"><div className="stat-card"><span>{t("Trạng thái", "Status")}</span><b>{status}</b></div>
      <div className="stat-card"><span>{t("Tin đã đọc", "Posts read")}</span><b>{f.received}</b></div>
      <div className="stat-card"><span>{t("Lệnh đã nhận", "Signals added")}</span><b>{f.accepted}</b></div>
      <div className="stat-card"><span>{t("Lần đọc cuối", "Last poll")}</span><b>{f.last_poll ? new Date(f.last_poll * 1000).toLocaleTimeString("vi-VN") : "—"}</b></div></div>
    {f.last_error && <p className="err">{f.last_error}</p>}
    {bot?.webhook && <p className="err">{t(`Bot này đang gắn webhook (${bot.webhook}) nên không đọc được tin. Dùng bot khác hoặc gỡ webhook.`, `This bot has a webhook set (${bot.webhook}) so it cannot read posts. Use another bot or remove the webhook.`)}</p>}
    <h3>{t("1. Bot Telegram", "1. Telegram bot")}</h3>
    <p className="hint">{t("Tạo bot mới với @BotFather (khuyên dùng, riêng cho việc đọc tin), lấy token, rồi thêm bot vào kênh với quyền quản trị viên. Không nhập thì dùng bot gửi tín hiệu hiện có (TELEGRAM_BOT_TOKEN).", "Create a new bot with @BotFather (recommended), copy the token, then add the bot to the channel as an admin. Leave empty to reuse the existing sender bot (TELEGRAM_BOT_TOKEN).")}</p>
    <div className="access-tools"><input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={f.own_token ? t("Đã lưu token (nhập để thay)", "Token saved (type to replace)") : f.has_token ? t("Đang dùng bot gửi tín hiệu hiện có", "Using the existing sender bot") : "123456:ABC…"} style={{ minWidth: 300 }} />
      <button disabled={!token.trim()} onClick={() => void save({ token }, t("Đã lưu token bot.", "Bot token saved."))}>{t("Lưu token", "Save token")}</button>
      {f.own_token && <button className="danger" onClick={() => void save({ clear_token: true }, t("Đã xóa token riêng.", "Own token removed."))}>{t("Xóa token", "Remove token")}</button>}
      {bot && <span className="hint">@{bot.username}</span>}</div>
    <h3>{t("2. Kênh Telegram", "2. Telegram channel")}</h3>
    <div className="access-tools"><input value={chat} onChange={(e) => setChat(e.target.value)} placeholder="-100123456789" style={{ minWidth: 220 }} />
      <button onClick={() => void save({ chat_id: chat }, t("Đã lưu kênh.", "Channel saved."))}>{t("Lưu kênh", "Save channel")}</button></div>
    {f.chats.length > 0 ? <p className="hint">{t("Kênh bot đã thấy (bấm để chọn):", "Channels the bot has seen (tap to pick):")} {f.chats.map((c) => <button key={c.id} className="chip" onClick={() => { setChat(c.id); void save({ chat_id: c.id }, t("Đã lưu kênh.", "Channel saved.")); }}>{c.title} <small>{c.id}</small></button>)}</p>
      : <p className="hint">{t("Chưa thấy kênh nào. Sau khi bật bên dưới và thêm bot vào kênh, đợi tin lệnh kế tiếp (hoặc đăng 1 tin bất kỳ vào kênh) — tên kênh sẽ hiện ở đây để bấm chọn.", "No channel seen yet. Enable below, add the bot to the channel and wait for the next post — the channel appears here to pick.")}</p>}
    <h3>{t("3. Bật đọc tin", "3. Turn on")}</h3>
    <div className="access-tools"><label><input type="checkbox" checked={f.enabled} disabled={!ready && !f.enabled} onChange={(e) => void save({ enabled: e.target.checked }, e.target.checked ? t("Đã bật.", "Enabled.") : t("Đã tắt.", "Disabled."))} /> {t("Đọc tín hiệu từ kênh và đưa lên Lệnh Live", "Read signals from the channel into Live Orders")}</label>
      {!f.has_token && <span className="hint">{t("(cần token bot)", "(bot token needed)")}</span>}{f.has_token && !f.chat_id && <span className="hint">{t("(cần chọn kênh)", "(pick a channel)")}</span>}</div>
    {msg && <p className="account-msg">{msg}</p>}
    <h3>{t("Thử đọc tin mẫu", "Try a sample post")}</h3>
    <textarea value={sample} onChange={(e) => setSample(e.target.value)} rows={5} style={{ width: "100%" }} />
    <div className="access-tools"><button onClick={() => void run(false)}>{t("Xem hệ thống đọc ra gì", "Preview parse")}</button><button onClick={() => void run(true)}>{t("Thêm thử vào Lệnh Live (đánh dấu TEST)", "Add to Live Orders as TEST")}</button></div>
    {test && (test.ok && test.signal
      ? <p className="account-msg">{test.signal.symbol} {test.signal.side} {test.signal.kind} · Entry {test.signal.entry}{test.signal.entry2 ? `–${test.signal.entry2}` : ""} · SL {test.signal.sl} · TP {test.signal.tps.join(" / ")}{test.signal.seq ? ` · #${test.signal.seq}` : ""}{test.added ? ` — ${test.added}` : ""}</p>
      : <p className="err">{test.error}</p>)}
    <h3>{t("Tin gần đây", "Recent posts")}</h3>
    <div className="table-wrap"><table><thead><tr><th>{t("Lúc", "When")}</th><th>{t("Kết quả", "Result")}</th><th>{t("Nội dung", "Text")}</th></tr></thead>
      <tbody>{f.recent.map((r, i) => <tr key={i}><td>{date(r.ts)}</td><td className={r.ok ? "left-ok" : "left-warn"}>{r.ok ? "✅ " : "⚠ "}{r.note}</td><td style={{ whiteSpace: "pre-wrap", maxWidth: 420 }}>{r.text}</td></tr>)}</tbody></table>
      {f.recent.length === 0 && <p className="empty-state">{t("Chưa có tin nào.", "No posts yet.")}</p>}</div>
  </div>;
}

function PlansTab({ onError }: { onError: (m: string) => void }) {
  const t = useT();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [pay, setPay] = useState<{ bank: { id: string; account: string; owner: string } | null; usdt_trc20: string | null; usdt_bep20: string | null } | null>(null);
  const [msg, setMsg] = useState("");
  const blank: Plan = { code: "", name: "", days: 30, price_vnd: 0, active: 1, sort: 9 };
  const [draft, setDraft] = useState<Plan>(blank);
  async function load() {
    try {
      setPlans((await get<{ plans: Plan[] }>("/api/admin/plans")).plans);
      setPay((await get<{ pay: typeof pay }>("/api/admin/config")).pay);
    } catch (e) { onError((e as Error).message); }
  }
  useEffect(() => { void load(); }, []);
  async function save(p: Plan) {
    try { await post("/api/admin/plans", { ...p, active: Boolean(p.active) }); setMsg(t(`Đã lưu gói ${p.code}.`, `Saved plan ${p.code}.`)); setDraft(blank); await load(); }
    catch (e) { onError((e as Error).message); }
  }
  const edit = (code: string, patch: Partial<Plan>) => setPlans((ps) => ps.map((p) => (p.code === code ? { ...p, ...patch } : p)));
  const row = (p: Plan, onChange: (patch: Partial<Plan>) => void, isNew = false) => <tr key={isNew ? "_new" : p.code}>
    <td>{isNew ? <input value={p.code} onChange={(e) => onChange({ code: e.target.value })} placeholder="m6" /> : <b>{p.code}</b>}</td>
    <td><input className="wide" value={p.name} onChange={(e) => onChange({ name: e.target.value })} placeholder={t("Buồng Lái 6 tháng", "6-month plan")} /></td>
    <td><input type="number" value={p.days} onChange={(e) => onChange({ days: Number(e.target.value) })} /></td>
    <td><input type="number" value={p.price_vnd} onChange={(e) => onChange({ price_vnd: Number(e.target.value) })} /><small>{money(p.price_vnd || 0)}</small></td>
    <td><input type="checkbox" checked={Boolean(p.active)} onChange={(e) => onChange({ active: e.target.checked ? 1 : 0 })} /></td>
    <td><input type="number" value={p.sort} onChange={(e) => onChange({ sort: Number(e.target.value) })} style={{ width: 60 }} /></td>
    <td><div className="row-actions"><button onClick={() => void save(p)}>{isNew ? t("Thêm", "Add") : t("Lưu", "Save")}</button></div></td>
  </tr>;
  return <div>
    <p className="hint">{t("Gói khách ngoài mua để dùng. Xác nhận thanh toán xong, hạn dùng của khách được cộng thêm đúng số ngày của gói. Bỏ tích \"Đang bán\" để ẩn gói.", "Plans guests can buy. Confirming a payment extends the customer's access by the plan's days. Untick \"On sale\" to hide a plan.")}</p>
    {msg && <p className="account-msg">{msg}</p>}
    <div className="table-wrap plans-edit"><table><thead><tr><th>{t("Mã", "Code")}</th><th>{t("Tên gói", "Name")}</th><th>{t("Số ngày", "Days")}</th><th>{t("Giá (đ)", "Price (VND)")}</th><th>{t("Đang bán", "On sale")}</th><th>{t("Thứ tự", "Order")}</th><th></th></tr></thead>
    <tbody>{plans.map((p) => row(p, (patch) => edit(p.code, patch)))}{row(draft, (patch) => setDraft((d) => ({ ...d, ...patch })), true)}</tbody></table></div>
    <h3>{t("Thông tin nhận tiền", "Payment details")}</h3>
    {pay?.bank ? <p>{t("Ngân hàng", "Bank")} <b>{pay.bank.id}</b> · {t("Số TK", "Account")} <b>{pay.bank.account}</b> · {pay.bank.owner}</p> : <p className="err">{t("Chưa cấu hình ngân hàng. Điền PAY_BANK_ID, PAY_BANK_ACCOUNT, PAY_BANK_OWNER trong file .env trên máy chủ rồi khởi động lại.", "No bank configured. Set PAY_BANK_ID, PAY_BANK_ACCOUNT, PAY_BANK_OWNER in the server .env and restart.")}</p>}
    {(pay?.usdt_trc20 || pay?.usdt_bep20) && <p>USDT{pay.usdt_trc20 ? ` TRC20: ${pay.usdt_trc20}` : ""}{pay.usdt_bep20 ? ` · BEP20: ${pay.usdt_bep20}` : ""}</p>}
  </div>;
}

export function AdminPage() {
  const t = useT();
  const [initialView] = useState(() => { const v = sessionStorage.getItem("adminView") ?? ""; sessionStorage.removeItem("adminView"); return v; });
  const [tab, setTab] = useState<Tab>(initialView === "payments" ? "payments" : initialView === "renew" || initialView === "access" ? "access" : "pending");
  const [users, setUsers] = useState<User[]>([]); const [total, setTotal] = useState(0);
  const [pending, setPending] = useState<User[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]); const [logs, setLogs] = useState<Log[]>([]);
  const [stats, setStats] = useState<Stats>({});
  const [payOn, setPayOn] = useState(false);
  useEffect(() => { get<{ payments?: boolean }>("/api/admin/config").then((c) => setPayOn(Boolean(c.payments))).catch(() => undefined); }, []);
  const [search, setSearch] = useState(""); const [status, setStatus] = useState("");
  const [error, setError] = useState(""); const [note, setNote] = useState("");
  const [temp, setTemp] = useState<{ login: string; password: string } | null>(null);

  async function refresh() {
    setError("");
    try {
      const [p, s] = await Promise.all([get<{ users: User[] }>("/api/users?status=pending&per_page=200"), get<Stats>("/api/admin/stats")]);
      setPending(p.users); setStats(s);
      if (tab === "users") { const u = await get<{ users: User[]; total: number }>(`/api/users?per_page=100&search=${encodeURIComponent(search)}&status=${encodeURIComponent(status)}`); setUsers(u.users); setTotal(u.total); }
      if (tab === "payments") setPayments((await get<{ payments: Payment[] }>("/api/vip/payments")).payments);
      if (tab === "logs") setLogs((await get<{ logs: Log[] }>("/api/admin/logs?limit=200")).logs);
    } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { void refresh(); }, [tab, status]);
  useEffect(() => { const id = setInterval(() => { if (tab === "pending") void refresh(); }, 30_000); return () => clearInterval(id); }, [tab]);

  async function userAction(u: User, action: "active" | "locked" | "delete" | "temp") {
    try {
      if (action === "delete") {
        if (!window.confirm(t(`Xóa hẳn tài khoản ${u.email ?? u.username}? Không hoàn tác được.`, `Permanently delete ${u.email ?? u.username}? This cannot be undone.`))) return;
        await post("/api/users/delete", { username: u.username });
      } else if (action === "temp") {
        if (!window.confirm(t(`Cấp mật khẩu tạm cho ${u.email ?? u.username}? Mật khẩu cũ (nếu có) sẽ mất hiệu lực.`, `Issue a temporary password for ${u.email ?? u.username}? Any old password stops working.`))) return;
        const r = await post<{ password: string; login: string }>("/api/admin/users/temp-password", { username: u.username });
        setTemp({ login: r.login, password: r.password });
      } else if (action === "locked") {
        const reason = window.prompt(t("Lý do khóa (khách sẽ thấy):", "Lock reason (shown to the customer):"), t("Admin khóa", "Locked by admin"));
        if (reason === null) return;
        await post("/api/users/status", { username: u.username, status: "locked", reason });
      } else await post("/api/users/status", { username: u.username, status: "active" });
      await refresh();
    } catch (e) { setError((e as Error).message); }
  }
  async function paymentAction(p: Payment, s: "confirmed" | "rejected") {
    const text = s === "confirmed" ? t(`Đã nhận đủ ${money(p.amount_vnd)} với nội dung ${p.payment_id}? Xác nhận sẽ cộng hạn dùng cho khách.`, `Received ${money(p.amount_vnd)} with memo ${p.payment_id}? Confirming extends the customer's access.`) : t(`Từ chối giao dịch ${p.payment_id}?`, `Reject payment ${p.payment_id}?`);
    if (!window.confirm(text)) return;
    try { await post("/api/vip/update-status", { payment_id: p.payment_id, status: s, note }); setNote(""); await refresh(); }
    catch (e) { setError((e as Error).message); }
  }
  const tempText = temp ? `Mật khẩu tạm Buồng Lái Vàng\nĐăng nhập: ${temp.login}\nMật khẩu: ${temp.password}\nVào ${location.origin}/auth → đăng nhập bằng mật khẩu → hệ thống sẽ yêu cầu đặt mật khẩu mới.` : "";

  return <section className="master admin-page"><div className="admin-head"><div><span className="eyebrow">{t("QUẢN TRỊ", "ADMIN")}</span><h2>KN Coffee Trading</h2></div><button className="account-btn" onClick={() => void refresh()}>{t("Làm mới", "Refresh")}</button></div>{error && <p className="err">{error}</p>}
    <div className="stat-grid">{([
      [t("Đang dùng", "Active access"), stats.access_ok, "access"],
      [t("Sắp hết hạn", "Expiring"), stats.access_expiring, "access"],
      [t("Đã hết hạn", "Expired"), stats.access_expired, "access"],
      [t("Xin gia hạn", "Renewal requests"), stats.renew_requests, "access"],
      [t("Chờ duyệt", "Pending"), stats.users_pending, "pending"],
      ...(payOn ? [[t("Chờ xác nhận thanh toán", "Payments to confirm"), stats.vip_pending, "payments"],
        [t("Doanh thu tháng này", "Revenue this month"), stats.revenue_month != null ? money(stats.revenue_month) : undefined, "payments"]] : []),
      [t("Tổng thành viên", "Members"), stats.users_total, "users"],
    ] as [string, number | string | undefined, Tab][]).map(([label, value, go]) => <button type="button" className="stat-card" key={label} onClick={() => setTab(go)}><span>{label}</span><b>{value ?? "—"}</b></button>)}</div>
    {temp && <div className="temp-box"><b>🔑 {t("Mật khẩu tạm — chỉ hiện một lần, gửi cho khách qua Telegram", "Temporary password — shown once, send it via Telegram")}</b><pre>{tempText}</pre><div className="row-actions"><button onClick={() => void navigator.clipboard.writeText(tempText)}>{t("Sao chép tin nhắn", "Copy message")}</button><button className="danger" onClick={() => setTemp(null)}>{t("Đóng", "Close")}</button></div></div>}
    <div className="admin-toolbar"><div className="admin-tabs">
      <button aria-pressed={tab === "pending"} onClick={() => setTab("pending")}>{t("Chờ duyệt", "Pending")}{pending.length ? ` (${pending.length})` : ""}</button>
      <button aria-pressed={tab === "access"} onClick={() => setTab("access")}>{t("Hạn dùng", "Access")}{stats.renew_requests ? ` (${stats.renew_requests})` : ""}</button>
      <button aria-pressed={tab === "users"} onClick={() => setTab("users")}>{t("Thành viên", "Members")}</button>
      <button aria-pressed={tab === "import"} onClick={() => setTab("import")}>{t("Nhập danh sách", "Import")}</button>
      <button aria-pressed={tab === "mt5"} onClick={() => setTab("mt5")}>{t("Kết nối MT5", "MT5")}</button>
      {payOn && <button aria-pressed={tab === "payments"} onClick={() => setTab("payments")}>{t("Thanh toán", "Payments")}{stats.vip_pending ? ` (${stats.vip_pending})` : ""}</button>}
      {payOn && <button aria-pressed={tab === "plans"} onClick={() => setTab("plans")}>{t("Gói", "Plans")}</button>}
      <button aria-pressed={tab === "logs"} onClick={() => setTab("logs")}>{t("Nhật ký", "Log")}</button>
    </div>{tab === "users" && <form onSubmit={(e) => { e.preventDefault(); void refresh(); }}><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("Mọi trạng thái", "All statuses")}</option><option value="active">{t("Hoạt động", "Active")}</option><option value="pending">{t("Chờ duyệt", "Pending")}</option><option value="locked">{t("Đã khóa", "Locked")}</option><option value="banned">{t("Cấm", "Banned")}</option><option value="no_password">{t("Chưa có mật khẩu", "No password")}</option></select><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Tìm tên, email, SĐT, số TK...", "Search name, email, phone, account...")}/><button>{t("Tìm", "Search")}</button></form>}</div>

    {tab === "pending" && <div className="table-wrap"><table><thead><tr><th>{t("Khách", "Customer")}</th><th>{t("Khách khai", "Claimed")}</th><th>{t("Thời gian", "Time")}</th><th>{t("Ghi vào hồ sơ", "Save to profile")}</th><th>{t("Thao tác", "Actions")}</th></tr></thead><tbody>{pending.map((u) => <PendingRow key={u.username} u={u} onDone={() => void refresh()} onError={setError} />)}</tbody></table>{pending.length === 0 && <p className="empty-state">{t("Không có khách nào chờ duyệt.", "No one is waiting.")}</p>}</div>}

    {tab === "users" && <><p className="hint">{t("Tổng", "Total")}: {total}{total > users.length ? ` · ${t("hiện", "showing")} ${users.length}` : ""}</p><div className="table-wrap"><table><thead><tr><th>{t("Thành viên", "Member")}</th><th>{t("Sàn / TK", "Broker / Account")}</th><th>{t("Loại / Hạn dùng", "Type / Access")}</th><th>{t("Trạng thái", "Status")}</th><th>{t("Đăng nhập", "Login")}</th><th>{t("Thao tác", "Actions")}</th></tr></thead><tbody>{users.map((u) => <tr key={u.username}>
      <td><Who u={u} /></td>
      <td>{u.ib_broker ? `${u.ib_broker} · ${u.ib_account || "?"}` : "—"}{u.ib_last_trade && <small>{t("GD cuối", "Last trade")} {u.ib_last_trade}</small>}</td>
      <td><KindTag k={u.role === "admin" ? "staff" : u.access_kind} /><small><Left u={u} /></small></td>
      <td><span className={`st st-${u.status}`}>{t(...(STATUS_LABEL[u.status] ?? [u.status, u.status]))}</span>{u.lock_reason && <small>{u.lock_reason}</small>}</td>
      <td>{u.google_linked ? "Google" : ""}{u.google_linked && u.has_password ? " + " : ""}{u.has_password ? t("Mật khẩu", "Password") : ""}{!u.google_linked && !u.has_password ? t("Chưa đăng nhập", "Never") : ""}<small>{date(u.last_login_at)}</small></td>
      <td><div className="row-actions">
        {u.check_link && <a className="btn-link" href={u.check_link} target="_blank" rel="noopener">🔎</a>}
        {u.status === "active" ? <button onClick={() => void userAction(u, "locked")}>{t("Khóa", "Lock")}</button> : <button onClick={() => void userAction(u, "active")}>{u.status === "pending" ? t("Duyệt", "Approve") : t("Mở khóa", "Unlock")}</button>}
        <button onClick={() => void userAction(u, "temp")}>🔑 {t("MK tạm", "Temp PW")}</button>
        <button className="danger" onClick={() => void userAction(u, "delete")}>{t("Xóa", "Delete")}</button>
      </div></td></tr>)}</tbody></table>{users.length === 0 && <p className="empty-state">{t("Không có thành viên phù hợp.", "No matching members.")}</p>}</div></>}

    {tab === "import" && <ImportTab onDone={() => void refresh()} />}

    {tab === "access" && <AccessTab initial={initialView === "renew" ? "renew" : ""} onError={setError} payOn={payOn} />}

    {tab === "mt5" && <Mt5Tab onError={setError} />}

    {tab === "plans" && <PlansTab onError={setError} />}

    {tab === "payments" && <><label className="admin-note">{t("Ghi chú duyệt", "Review note")} <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Tùy chọn", "Optional")}/></label><div className="table-wrap"><table><thead><tr><th>{t("Mã", "ID")}</th><th>{t("Thành viên", "Member")}</th><th>{t("Gói / Số tiền", "Plan / Amount")}</th><th>{t("Phương thức", "Method")}</th><th>{t("Trạng thái", "Status")}</th><th>{t("Thời gian", "Time")}</th><th>{t("Thao tác", "Actions")}</th></tr></thead><tbody>{payments.map((p) => <tr key={p.payment_id}><td>{p.payment_id}</td><td>{p.username}</td><td>{p.plan}<small>{money(p.amount_vnd)}</small></td><td>{p.method}</td><td>{p.status}</td><td>{date(p.created_at)}</td><td>{p.status === "pending" ? <div className="row-actions"><button onClick={() => void paymentAction(p, "confirmed")}>{t("Duyệt", "Approve")}</button><button className="danger" onClick={() => void paymentAction(p, "rejected")}>{t("Từ chối", "Reject")}</button></div> : "—"}</td></tr>)}</tbody></table>{payments.length === 0 && <p className="empty-state">{t("Chưa có giao dịch.", "No payments yet.")}</p>}</div></>}

    {tab === "logs" && <div className="table-wrap"><table><thead><tr><th>{t("Thời gian", "Time")}</th><th>{t("Người làm", "Actor")}</th><th>{t("Việc", "Action")}</th><th>{t("Đối tượng", "Target")}</th><th>{t("Chi tiết", "Detail")}</th></tr></thead><tbody>{logs.map((l) => <tr key={l.id}><td>{date(l.ts)}</td><td>{l.actor}</td><td>{l.action}</td><td>{l.target}</td><td>{l.detail}</td></tr>)}</tbody></table>{logs.length === 0 && <p className="empty-state">{t("Chưa có nhật ký.", "No entries yet.")}</p>}</div>}
  </section>;
}
