/** Main shell: macro, AI analysis, member account and admin surfaces. */
import { useEffect, useState } from "react";
import { api } from "./api/client";
import type { MacroData, OrdersData } from "./api/types";
import { usePolling } from "./hooks/usePolling";
import { useStoredState } from "./hooks/useStoredState";
import { Header } from "./components/layout/Header";
import { SessionBar } from "./components/layout/SessionBar";
import { NewsCountdown } from "./components/layout/NewsCountdown";
import { Toasts } from "./features/alerts/AlertUI";
import { useOrderAlerts } from "./features/alerts/useOrderAlerts";
import { usePriceWatch } from "./features/alerts/usePriceWatch";
import { MacroPage } from "./features/macro/MacroPage";
import { AiPage } from "./features/ai/AiPage";
import { AccountPage } from "./features/account/AccountPage";
import { AdminPage } from "./features/admin/AdminPage";
import { LabPage } from "./features/lab/LabPage";
import "./styles/lab.css";
import "./styles/account.css";
import { useT } from "./i18n/lang";

type Page = "macro" | "ai" | "stats" | "account" | "admin" | "lab";
const MACRO_MS = 30_000;
const ORDERS_MS = 3_000;   // Lệnh Live: tải ở mọi tab để thông báo lệnh luôn chạy

export function App() {
  const t = useT();
  const [stored, setPage] = useStoredState<string>("page", "macro");
  // Link từ tin Telegram quản trị: /?page=admin → mở thẳng tab Quản trị
  useEffect(() => {
    const want = new URLSearchParams(location.search).get("page");
    const view = new URLSearchParams(location.search).get("view");
    if (want === "admin" && view) sessionStorage.setItem("adminView", view);
    if (want === "admin" || want === "account") { setPage(want); history.replaceState(null, "", location.pathname); }
  }, []);
  const page: Page = stored === "stats" ? "ai" : stored === "ai" || stored === "account" || stored === "admin" || stored === "lab" ? stored : "macro";
  const [macro, setMacro] = useState<MacroData | null>(null);
  const [netErr, setNetErr] = useState(false);
  const [orders, setOrders] = useState<OrdersData | null>(null);
  const [account, setAccount] = useState<{ username: string; role: string } | null>(null);
  const [daysLeft, setDaysLeft] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "same-origin" }).then(async (r) => r.ok ? r.json() : null)
      .then((d) => { setAccount(d?.ok ? { username: d.username, role: d.role } : null); setDaysLeft(d?.ok ? d.user?.days_left ?? null : null); }).catch(() => setAccount(null));
  }, []);

  // Mục Chỉ báo: chỉ hiện khi máy chủ có mục này và người đang dùng là admin (vào còn phải nhập mật khẩu riêng)
  const [lab, setLab] = useState(false);
  useEffect(() => {
    fetch("/api/lab/status").then((r) => (r.ok ? r.json() : null)).then((d) => setLab(Boolean(d?.lab))).catch(() => setLab(false));
  }, [account?.username]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    setAccount(null);
    setPage("account");
  }

  usePolling(async () => {
    try { setMacro(await api.macro()); setNetErr(false); }
    catch { setNetErr(true); }
  }, MACRO_MS);

  const loadOrders = async () => setOrders(await api.orders());
  usePolling(loadOrders, ORDERS_MS);
  useOrderAlerts(orders);
  usePriceWatch();

  return (
    <div className="wrap">
      <Header />
      <SessionBar />
      <NewsCountdown events={macro?.calendar} />
      {daysLeft != null && daysLeft <= 7 && <button type="button" className="expiry-bar" onClick={() => setPage("account")}>⏳ {t(`Tài khoản còn ${daysLeft} ngày sử dụng — bấm để gia hạn`, `${daysLeft} days of access left — tap to renew`)}</button>}
      <div className="tabs" role="tablist">
        <Tab on={page === "macro"} go={() => setPage("macro")} icon="📊" label={t("VĨ MÔ", "MACRO")} short={t("Vĩ mô", "Macro")} />
        <Tab on={page === "ai"} go={() => setPage("ai")} icon="🧠" label={t("AI - TÍN HIỆU", "AI - SIGNALS")} short={t("AI - TH", "AI - SIG")} />
        {account?.role === "admin" && <Tab on={false} go={() => window.open("/gioi-thieu", "_blank")} icon="🏠" label={t("TRANG CHỦ", "HOME PAGE")} short={t("Trang chủ", "Home")} />}
        <Tab on={page === "account"} go={() => setPage("account")} icon="👤" label={t("TÀI KHOẢN", "ACCOUNT")} short={t("Tài khoản", "Account")} />
        {account?.role === "admin" && <Tab on={page === "admin"} go={() => setPage("admin")} icon="⚙" label={t("QUẢN TRỊ", "ADMIN")} short={t("Quản trị", "Admin")} />}
        {lab && <Tab on={page === "lab"} go={() => setPage("lab")} icon="🧪" label={t("CHỈ BÁO", "INDICATOR")} short={t("Chỉ báo", "Indicator")} />}
      </div>

      {page === "lab" && lab ? <LabPage /> : page === "macro" ? <MacroPage data={macro} /> : page === "ai" ? <AiPage orders={orders} reloadOrders={loadOrders} /> : page === "admin" ? <AdminPage /> : <AccountPage account={account} onLogout={logout} />}

      <p className="foot">
        <span>{t("Cập nhật lúc", "Updated at")} <b>{macro?.updated || "—"}</b></span> · {netErr ? <span className="err">{t("Mất kết nối tới app.", "Lost connection to the app.")}</span> : macro?.error && <span className="err">⚠ {macro.error}</span>}
      </p>
      <Toasts />
    </div>
  );
}

/** Nút tab: màn hình rộng hiện "📊 VĨ MÔ"; điện thoại hiện biểu tượng ở trên + tên ngắn ở dưới (không gãy dòng, không tràn). */
function Tab({ on, go, icon, label, short }: { on: boolean; go: () => void; icon: string; label: string; short: string }) {
  return (
    <button type="button" role="tab" className="tab" aria-pressed={on} aria-selected={on} aria-label={label} onClick={go}>
      <span className="tab-ic" aria-hidden="true">{icon}</span>
      <span className="tab-long">{label}</span>
      <span className="tab-short" aria-hidden="true">{short}</span>
    </button>
  );
}
