import { useEffect, useMemo, useState } from "react";
import { useT } from "../../i18n/lang";
import { parseImport, type ImportRow } from "./csv";

type User = {
  username: string; email: string | null; full_name?: string; avatar?: string; phone?: string; role: string; status: string; lock_reason?: string;
  source?: string; vip_tier?: string; vip_expiry?: number | null; has_password: boolean; google_linked: boolean; ib_exempt?: number;
  ib_broker?: string; ib_account?: string; ib_staff?: string; ib_last_trade?: string; claim_broker?: string; claim_account?: string; claim_note?: string;
  claim_at?: number | null; created_at: number; last_login_at?: number | null; check_link?: string;
};
type Payment = { payment_id: string; username: string; plan: string; amount_vnd: number; method: string; status: string; created_at: number };
type Log = { id: number; ts: number; actor: string; action: string; target: string; detail: string };
type Stats = Record<string, number>;
type Tab = "pending" | "users" | "import" | "payments" | "logs";

async function get<T>(url: string): Promise<T> { const r = await fetch(url, { credentials: "same-origin" }); const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "Không tải được dữ liệu"); return d; }
async function post<T = Record<string, unknown>>(url: string, data: unknown): Promise<T> { const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(data) }); const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "Không lưu được"); return d; }
const money = (n: number) => new Intl.NumberFormat("vi-VN").format(n) + " ₫";
const date = (n?: number | null) => (n ? new Date(n * 1000).toLocaleString("vi-VN") : "—");
const BROKERS = ["GTC", "Exness", "Vantage", "VT Markets", "HFM"];
const STATUS_LABEL: Record<string, [string, string]> = { active: ["Hoạt động", "Active"], pending: ["Chờ duyệt", "Pending"], locked: ["Đã khóa", "Locked"], banned: ["Cấm", "Banned"] };

function Who({ u }: { u: User }) {
  return <div className="who-cell">{u.avatar ? <img src={u.avatar} alt="" referrerPolicy="no-referrer" /> : <span className="dot-av">{(u.full_name || u.username).slice(0, 1).toUpperCase()}</span>}<div><b>{u.full_name || u.username}</b><small>{u.email ?? u.username}</small></div></div>;
}

function PendingRow({ u, onDone, onError }: { u: User; onDone: () => void; onError: (m: string) => void }) {
  const t = useT();
  const [broker, setBroker] = useState(u.claim_broker || "");
  const [account, setAccount] = useState(u.claim_account || "");
  async function approve() {
    try { await post("/api/admin/users/approve", { username: u.username, ib_broker: broker, ib_account: account }); onDone(); } catch (e) { onError((e as Error).message); }
  }
  async function reject() {
    const reason = window.prompt(t("Lý do từ chối (khách sẽ thấy):", "Reason (shown to the customer):"), t("Chưa tìm thấy tài khoản sàn thuộc hệ thống KN", "No broker account found under KN"));
    if (reason === null) return;
    try { await post("/api/admin/users/reject", { username: u.username, reason }); onDone(); } catch (e) { onError((e as Error).message); }
  }
  return <tr>
    <td><Who u={u} /></td>
    <td>{u.claim_broker || u.claim_account ? <>{u.claim_broker || "?"} · {u.claim_account || "?"}</> : <span className="dim">—</span>}{u.claim_note && <small>📝 {u.claim_note}</small>}</td>
    <td>{date(u.claim_at || u.created_at)}<small>{u.source}</small></td>
    <td><div className="approve-form">
      <select value={broker} onChange={(e) => setBroker(e.target.value)}><option value="">{t("Sàn", "Broker")}</option>{BROKERS.map((b) => <option key={b}>{b}</option>)}</select>
      <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder={t("Số TK", "Account")} />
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

export function AdminPage() {
  const t = useT();
  const [tab, setTab] = useState<Tab>("pending");
  const [users, setUsers] = useState<User[]>([]); const [total, setTotal] = useState(0);
  const [pending, setPending] = useState<User[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]); const [logs, setLogs] = useState<Log[]>([]);
  const [stats, setStats] = useState<Stats>({});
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
    const text = s === "confirmed" ? t(`Xác nhận giao dịch ${p.payment_id} và cấp quyền VIP?`, `Confirm payment ${p.payment_id} and grant VIP?`) : t(`Từ chối giao dịch ${p.payment_id}?`, `Reject payment ${p.payment_id}?`);
    if (!window.confirm(text)) return;
    try { await post("/api/vip/update-status", { payment_id: p.payment_id, status: s, note }); setNote(""); await refresh(); }
    catch (e) { setError((e as Error).message); }
  }
  const tempText = temp ? `Mật khẩu tạm Buồng Lái Vàng\nĐăng nhập: ${temp.login}\nMật khẩu: ${temp.password}\nVào ${location.origin}/auth → đăng nhập bằng mật khẩu → hệ thống sẽ yêu cầu đặt mật khẩu mới.` : "";

  return <section className="master admin-page"><div className="admin-head"><div><span className="eyebrow">{t("QUẢN TRỊ", "ADMIN")}</span><h2>KN Coffee Trading</h2></div><button className="account-btn" onClick={() => void refresh()}>{t("Làm mới", "Refresh")}</button></div>{error && <p className="err">{error}</p>}
    <div className="stat-grid">{[[t("Thành viên", "Members"), stats.users_total], [t("Chờ duyệt", "Pending"), stats.users_pending], [t("Đã khóa", "Locked"), stats.users_locked], [t("Chưa có mật khẩu", "No password"), stats.users_no_password]].map(([label, value]) => <div className="stat-card" key={String(label)}><span>{label}</span><b>{value ?? "—"}</b></div>)}</div>
    {temp && <div className="temp-box"><b>🔑 {t("Mật khẩu tạm — chỉ hiện một lần, gửi cho khách qua Telegram", "Temporary password — shown once, send it via Telegram")}</b><pre>{tempText}</pre><div className="row-actions"><button onClick={() => void navigator.clipboard.writeText(tempText)}>{t("Sao chép tin nhắn", "Copy message")}</button><button className="danger" onClick={() => setTemp(null)}>{t("Đóng", "Close")}</button></div></div>}
    <div className="admin-toolbar"><div className="admin-tabs">
      <button aria-pressed={tab === "pending"} onClick={() => setTab("pending")}>{t("Chờ duyệt", "Pending")}{pending.length ? ` (${pending.length})` : ""}</button>
      <button aria-pressed={tab === "users"} onClick={() => setTab("users")}>{t("Thành viên", "Members")}</button>
      <button aria-pressed={tab === "import"} onClick={() => setTab("import")}>{t("Nhập danh sách", "Import")}</button>
      <button aria-pressed={tab === "payments"} onClick={() => setTab("payments")}>{t("Thanh toán VIP", "VIP payments")}</button>
      <button aria-pressed={tab === "logs"} onClick={() => setTab("logs")}>{t("Nhật ký", "Log")}</button>
    </div>{tab === "users" && <form onSubmit={(e) => { e.preventDefault(); void refresh(); }}><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("Mọi trạng thái", "All statuses")}</option><option value="active">{t("Hoạt động", "Active")}</option><option value="pending">{t("Chờ duyệt", "Pending")}</option><option value="locked">{t("Đã khóa", "Locked")}</option><option value="banned">{t("Cấm", "Banned")}</option><option value="no_password">{t("Chưa có mật khẩu", "No password")}</option></select><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Tìm tên, email, SĐT, số TK...", "Search name, email, phone, account...")}/><button>{t("Tìm", "Search")}</button></form>}</div>

    {tab === "pending" && <div className="table-wrap"><table><thead><tr><th>{t("Khách", "Customer")}</th><th>{t("Khách khai", "Claimed")}</th><th>{t("Thời gian", "Time")}</th><th>{t("Ghi vào hồ sơ", "Save to profile")}</th><th>{t("Thao tác", "Actions")}</th></tr></thead><tbody>{pending.map((u) => <PendingRow key={u.username} u={u} onDone={() => void refresh()} onError={setError} />)}</tbody></table>{pending.length === 0 && <p className="empty-state">{t("Không có khách nào chờ duyệt.", "No one is waiting.")}</p>}</div>}

    {tab === "users" && <><p className="hint">{t("Tổng", "Total")}: {total}{total > users.length ? ` · ${t("hiện", "showing")} ${users.length}` : ""}</p><div className="table-wrap"><table><thead><tr><th>{t("Thành viên", "Member")}</th><th>{t("Sàn / TK", "Broker / Account")}</th><th>{t("Vai trò / Gói", "Role / Plan")}</th><th>{t("Trạng thái", "Status")}</th><th>{t("Đăng nhập", "Login")}</th><th>{t("Thao tác", "Actions")}</th></tr></thead><tbody>{users.map((u) => <tr key={u.username}>
      <td><Who u={u} /></td>
      <td>{u.ib_broker ? `${u.ib_broker} · ${u.ib_account || "?"}` : "—"}{u.ib_last_trade && <small>{t("GD cuối", "Last trade")} {u.ib_last_trade}</small>}</td>
      <td>{u.role} / {u.vip_tier || "free"}<small>{u.source}</small></td>
      <td><span className={`st st-${u.status}`}>{t(...(STATUS_LABEL[u.status] ?? [u.status, u.status]))}</span>{u.lock_reason && <small>{u.lock_reason}</small>}</td>
      <td>{u.google_linked ? "Google" : ""}{u.google_linked && u.has_password ? " + " : ""}{u.has_password ? t("Mật khẩu", "Password") : ""}{!u.google_linked && !u.has_password ? t("Chưa đăng nhập", "Never") : ""}<small>{date(u.last_login_at)}</small></td>
      <td><div className="row-actions">
        {u.check_link && <a className="btn-link" href={u.check_link} target="_blank" rel="noopener">🔎</a>}
        {u.status === "active" ? <button onClick={() => void userAction(u, "locked")}>{t("Khóa", "Lock")}</button> : <button onClick={() => void userAction(u, "active")}>{u.status === "pending" ? t("Duyệt", "Approve") : t("Mở khóa", "Unlock")}</button>}
        <button onClick={() => void userAction(u, "temp")}>🔑 {t("MK tạm", "Temp PW")}</button>
        <button className="danger" onClick={() => void userAction(u, "delete")}>{t("Xóa", "Delete")}</button>
      </div></td></tr>)}</tbody></table>{users.length === 0 && <p className="empty-state">{t("Không có thành viên phù hợp.", "No matching members.")}</p>}</div></>}

    {tab === "import" && <ImportTab onDone={() => void refresh()} />}

    {tab === "payments" && <><label className="admin-note">{t("Ghi chú duyệt", "Review note")} <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Tùy chọn", "Optional")}/></label><div className="table-wrap"><table><thead><tr><th>{t("Mã", "ID")}</th><th>{t("Thành viên", "Member")}</th><th>{t("Gói / Số tiền", "Plan / Amount")}</th><th>{t("Phương thức", "Method")}</th><th>{t("Trạng thái", "Status")}</th><th>{t("Thời gian", "Time")}</th><th>{t("Thao tác", "Actions")}</th></tr></thead><tbody>{payments.map((p) => <tr key={p.payment_id}><td>{p.payment_id}</td><td>{p.username}</td><td>{p.plan}<small>{money(p.amount_vnd)}</small></td><td>{p.method}</td><td>{p.status}</td><td>{date(p.created_at)}</td><td>{p.status === "pending" ? <div className="row-actions"><button onClick={() => void paymentAction(p, "confirmed")}>{t("Duyệt", "Approve")}</button><button className="danger" onClick={() => void paymentAction(p, "rejected")}>{t("Từ chối", "Reject")}</button></div> : "—"}</td></tr>)}</tbody></table>{payments.length === 0 && <p className="empty-state">{t("Chưa có giao dịch.", "No payments yet.")}</p>}</div></>}

    {tab === "logs" && <div className="table-wrap"><table><thead><tr><th>{t("Thời gian", "Time")}</th><th>{t("Người làm", "Actor")}</th><th>{t("Việc", "Action")}</th><th>{t("Đối tượng", "Target")}</th><th>{t("Chi tiết", "Detail")}</th></tr></thead><tbody>{logs.map((l) => <tr key={l.id}><td>{date(l.ts)}</td><td>{l.actor}</td><td>{l.action}</td><td>{l.target}</td><td>{l.detail}</td></tr>)}</tbody></table>{logs.length === 0 && <p className="empty-state">{t("Chưa có nhật ký.", "No entries yet.")}</p>}</div>}
  </section>;
}
