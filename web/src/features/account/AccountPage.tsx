import { useEffect, useState } from "react";
import { useT } from "../../i18n/lang";

type Account = { username: string; role: string };
type Me = {
  username: string; email: string | null; full_name: string; avatar: string; role: string; status: string; vip_tier: string; vip_expiry: number | null;
  has_password: boolean; must_change_password: boolean; google_linked: boolean; ib_broker: string; ib_account: string;
};
type Payment = { payment_id: string; plan: string; amount_vnd: number; method: string; status: string; created_at: number };
const money = (n: number) => new Intl.NumberFormat("vi-VN").format(n) + " ₫";
const date = (n: number) => new Date(n * 1000).toLocaleString("vi-VN");

function PasswordBox({ me, onDone }: { me: Me; onDone: () => void }) {
  const t = useT();
  const [cur, setCur] = useState(""); const [next, setNext] = useState(""); const [again, setAgain] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const needCurrent = me.has_password && !me.must_change_password;
  async function save(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    if (next !== again) { setMsg({ ok: false, text: t("Hai lần nhập mật khẩu mới không khớp", "The new passwords do not match") }); return; }
    const r = await fetch("/api/auth/change-password", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ current_password: cur, new_password: next }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? t("Không đổi được mật khẩu", "Could not change password") }); return; }
    setCur(""); setNext(""); setAgain(""); setMsg({ ok: true, text: d.message ?? "OK" }); onDone();
  }
  return <form className="pw-box" onSubmit={(e) => void save(e)}>
    <h3>{me.has_password ? t("Đổi mật khẩu", "Change password") : t("Đặt mật khẩu", "Set a password")}</h3>
    {!me.has_password && <p className="hint">{t("Tài khoản của bạn chưa có mật khẩu (đang đăng nhập bằng Google). Đặt mật khẩu để có thể đăng nhập bằng email + mật khẩu.", "Your account has no password yet (signed in with Google). Set one to also sign in with email + password.")}</p>}
    {needCurrent && <label>{t("Mật khẩu hiện tại", "Current password")}<input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required /></label>}
    <label>{t("Mật khẩu mới (ít nhất 8 ký tự)", "New password (min 8 characters)")}<input type="password" value={next} minLength={8} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /></label>
    <label>{t("Nhập lại mật khẩu mới", "Repeat new password")}<input type="password" value={again} minLength={8} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
    <button>{t("Lưu mật khẩu", "Save password")}</button>
    {msg && <p className={msg.ok ? "account-msg" : "err"}>{msg.text}</p>}
  </form>;
}

export function AccountPage({ account, onLogout }: { account: Account | null; onLogout: () => void }) {
  const t = useT();
  const [me, setMe] = useState<Me | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadMe = () => fetch("/api/auth/me", { credentials: "same-origin" }).then((r) => r.ok ? r.json() : null).then((d) => setMe(d?.user ?? null)).catch(() => undefined);
  useEffect(() => {
    if (!account) return;
    void loadMe();
    fetch("/api/vip/my-payments", { credentials: "same-origin" }).then((r) => r.json()).then((d) => { if (Array.isArray(d.payments)) setPayments(d.payments); }).catch(() => undefined);
  }, [account]);
  async function buy(plan: string, method: string) {
    setError(""); setNotice("");
    try {
      const r = await fetch("/api/vip/submit", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ plan, method }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? t("Không gửi được yêu cầu", "Could not send the request"));
      setNotice(t(`Đã tạo yêu cầu ${data.payment_id} · ${money(data.amount_vnd)}. Trạng thái: chờ xác nhận.`, `Request ${data.payment_id} created · ${money(data.amount_vnd)}. Status: awaiting confirmation.`));
      const p = await fetch("/api/vip/my-payments", { credentials: "same-origin" }).then((x) => x.json()); setPayments(p.payments ?? []);
    } catch (e) { setError((e as Error).message); }
  }
  const name = me?.full_name || account?.username;
  return <section className="master account-page"><div className="account-head"><div className="account-who">{me?.avatar && <img src={me.avatar} alt="" referrerPolicy="no-referrer" />}<div><span className="eyebrow">{t("TÀI KHOẢN", "ACCOUNT")}</span><h2>{account ? `${t("Xin chào", "Hello")}, ${name}` : t("Đăng nhập thành viên", "Member sign-in")}</h2>{account ? <p>{me?.email ?? account.username} · {t("Vai trò", "Role")}: {account.role}</p> : <p>{t("Đăng nhập bằng Gmail để vào Buồng Lái Vàng.", "Sign in with Gmail to open the cockpit.")}</p>}</div></div>{account ? <button className="account-btn" onClick={onLogout}>{t("Đăng xuất", "Sign out")}</button> : <a className="account-btn" href="/auth">{t("Đăng nhập", "Sign in")}</a>}</div>
  {account && me && <div className="account-info">
    <div className="stat-card"><span>{t("Đăng nhập Google", "Google sign-in")}</span><b>{me.google_linked ? t("Đã liên kết", "Linked") : t("Chưa", "No")}</b></div>
    <div className="stat-card"><span>{t("Tài khoản sàn", "Broker account")}</span><b>{me.ib_broker ? `${me.ib_broker}${me.ib_account ? " · " + me.ib_account : ""}` : "—"}</b></div>
    <div className="stat-card"><span>{t("Gói", "Plan")}</span><b>{me.vip_tier || "free"}{me.vip_expiry ? ` · ${new Date(me.vip_expiry * 1000).toLocaleDateString("vi-VN")}` : ""}</b></div>
  </div>}
  {account && me && <PasswordBox me={me} onDone={() => void loadMe()} />}
  {account && <><h3>{t("Gói thành viên", "Membership plans")}</h3><div className="plan-grid"><article><b>STARTER · {t("30 ngày", "30 days")}</b><strong>{money(1_200_000)}</strong><button onClick={() => buy("STARTER", "vietqr")}>{t("Yêu cầu VietQR", "Request VietQR")}</button><button className="secondary" onClick={() => buy("STARTER", "TRC20")}>{t("Yêu cầu Crypto", "Request Crypto")}</button></article><article className="featured"><b>PRO TRADER · {t("90 ngày", "90 days")}</b><strong>{money(2_880_000)}</strong><button onClick={() => buy("PRO TRADER", "vietqr")}>{t("Yêu cầu VietQR", "Request VietQR")}</button><button className="secondary" onClick={() => buy("PRO TRADER", "TRC20")}>{t("Yêu cầu Crypto", "Request Crypto")}</button></article><article><b>LIFETIME VIP</b><strong>{money(9_990_000)}</strong><button onClick={() => buy("LIFETIME VIP", "vietqr")}>{t("Yêu cầu VietQR", "Request VietQR")}</button><button className="secondary" onClick={() => buy("LIFETIME VIP", "BEP20")}>{t("Yêu cầu Crypto", "Request Crypto")}</button></article></div><p className="account-msg">{notice || error}</p><h3>{t("Lịch sử thanh toán", "Payment history")}</h3>{payments.length ? <div className="table-wrap"><table><thead><tr><th>{t("Mã giao dịch", "Payment ID")}</th><th>{t("Gói", "Plan")}</th><th>{t("Số tiền", "Amount")}</th><th>{t("Phương thức", "Method")}</th><th>{t("Trạng thái", "Status")}</th><th>{t("Thời gian", "Time")}</th></tr></thead><tbody>{payments.map((p) => <tr key={p.payment_id}><td>{p.payment_id}</td><td>{p.plan}</td><td>{money(p.amount_vnd)}</td><td>{p.method}</td><td>{p.status}</td><td>{date(p.created_at)}</td></tr>)}</tbody></table></div> : <p className="empty-state">{t("Chưa có yêu cầu thanh toán.", "No payment requests yet.")}</p>}</>}
  </section>;
}
