/**
 * Kiểm tra khách có thuộc hệ thống KN không (giống trang Check link trên KN Portal: 5 sàn GTC, Exness, Vantage, VT Markets, HFM).
 *
 * IB_CHECK_MODE=manual (mặc định): không gọi gì — admin tự tra trên KN Portal rồi bấm duyệt.
 * IB_CHECK_MODE=api: gọi IB_CHECK_API_URL.
 *
 * Yêu cầu gửi đi (POST, JSON):
 *   Authorization: Bearer <IB_CHECK_API_KEY>      (gửi kèm X-API-Key cùng giá trị)
 *   { "email": "khach@gmail.com", "broker": "HFM", "account": "123456" }     — broker/account có thể trống
 *
 * Phản hồi mong đợi (đề xuất cho KN Portal):
 *   { "found": true, "brokers": [
 *       { "broker": "Vantage", "status": "in_kn", "staff": "Vượng", "account_type": "Standard STP",
 *         "last_trade": "2026-12-09", "trading": true, "deposited": true,
 *         "accounts": [ { "login": "36733698", "rebate_link": "32363125", "detail": "..." } ] },
 *       { "broker": "GTC", "status": "not_in_kn" },
 *       { "broker": "HFM", "status": "need_account" } ] }
 * Bộ đọc bên dưới chấp nhận vài biến thể (results thay brokers, found/in_kn dạng true/false…).
 */
import { config } from "../config.js";

export const BROKERS = ["GTC", "Exness", "Vantage", "VT Markets", "HFM"] as const;

export type BrokerStatus = "in_kn" | "not_in_kn" | "need_account" | "unknown";
export interface BrokerResult {
  broker: string;
  status: BrokerStatus;
  staff?: string;
  account_type?: string;
  last_trade?: string;
  trading?: boolean;
  deposited?: boolean;
  accounts?: { login: string; rebate_link?: string; detail?: string }[];
}
export interface IbCheck {
  /** false = không gọi được API (lỗi mạng, chế độ manual…) → không được dùng để khóa ai. */
  ok: boolean;
  error?: string;
  inKn: boolean;
  brokers: BrokerResult[];
  /** Ngày giao dịch cuối gần nhất trong các sàn "Đã có" (YYYY-MM-DD) */
  lastTrade: string | null;
  /** Sàn/TK/nhân viên đầu tiên tìm thấy — để ghi vào hồ sơ */
  broker: string;
  account: string;
  staff: string;
  checkedAt: number;
}

const str = (v: unknown) => (v == null ? "" : String(v).trim());

function normStatus(b: Record<string, unknown>): BrokerStatus {
  const s = str(b.status ?? b.result ?? b.state).toLowerCase();
  if (b.in_kn === true || b.found === true || ["in_kn", "found", "yes", "ok", "member", "da_co", "đã có"].includes(s)) return "in_kn";
  if (b.in_kn === false || b.found === false || ["not_in_kn", "not_found", "no", "none", "khong_thuoc", "không thuộc hệ thống kn"].includes(s)) return "not_in_kn";
  if (["need_account", "need_login", "need_id", "need_input"].includes(s)) return "need_account";
  return "unknown";
}

/** Chuẩn hoá ngày về YYYY-MM-DD (nhận 2026-12-09, 09/12/2026, số giây/mili giây Unix). */
export function normDate(v: unknown): string {
  if (v == null || v === "") return "";
  if (typeof v === "number") { const ms = v > 1e12 ? v : v * 1000; return new Date(ms).toISOString().slice(0, 10); }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}

export function parseIbResponse(data: unknown): Omit<IbCheck, "checkedAt"> {
  const d = (data ?? {}) as Record<string, unknown>;
  const list = (Array.isArray(d.brokers) ? d.brokers : Array.isArray(d.results) ? d.results : Array.isArray(d.data) ? d.data : []) as Record<string, unknown>[];
  const brokers: BrokerResult[] = list.map((b) => ({
    broker: str(b.broker ?? b.san ?? b.name),
    status: normStatus(b),
    staff: str(b.staff ?? b.care ?? b.owner) || undefined,
    account_type: str(b.account_type ?? b.type) || undefined,
    last_trade: normDate(b.last_trade ?? b.last_trade_at ?? b.lastTrade) || undefined,
    trading: typeof b.trading === "boolean" ? b.trading : undefined,
    deposited: typeof b.deposited === "boolean" ? b.deposited : undefined,
    accounts: Array.isArray(b.accounts)
      ? (b.accounts as Record<string, unknown>[]).map((a) => ({ login: str(a.login ?? a.account ?? a.so_tk), rebate_link: str(a.rebate_link ?? a.rebate) || undefined, detail: str(a.detail) || undefined })).filter((a) => a.login)
      : undefined,
  }));
  const hits = brokers.filter((b) => b.status === "in_kn");
  const inKn = hits.length > 0 || (brokers.length === 0 && (d.found === true || d.in_kn === true));
  const dates = hits.map((b) => b.last_trade).filter((x): x is string => Boolean(x)).sort();
  const first = hits[0];
  return {
    ok: true, inKn, brokers,
    lastTrade: dates.length ? dates[dates.length - 1] : (normDate(d.last_trade) || null),
    broker: first?.broker ?? "", account: first?.accounts?.[0]?.login ?? "", staff: first?.staff ?? "",
  };
}

export async function checkIb(email: string, claim?: { broker?: string; account?: string }): Promise<IbCheck> {
  const checkedAt = Date.now() / 1000;
  const empty = { inKn: false, brokers: [], lastTrade: null, broker: "", account: "", staff: "", checkedAt };
  if (config.ib.mode() !== "api") return { ok: false, error: "manual", ...empty };
  const url = config.ib.apiUrl();
  if (!url) return { ok: false, error: "Chưa cấu hình IB_CHECK_API_URL", ...empty };
  try {
    const key = config.ib.apiKey();
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}`, "X-API-Key": key } : {}) },
      body: JSON.stringify({ email, broker: claim?.broker ?? "", account: claim?.account ?? "" }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return { ok: false, error: `API KN Portal HTTP ${res.status}`, ...empty };
    return { ...parseIbResponse(await res.json()), checkedAt };
  } catch (e) {
    return { ok: false, error: `API KN Portal: ${(e as Error).message}`, ...empty };
  }
}

export type Verdict = "ok" | "not_in_kn" | "inactive" | "unknown";

/** Kết luận từ 1 lần kiểm tra: ok / không thuộc KN / ngừng giao dịch quá lâu / không rõ (API lỗi). */
export function verdict(c: IbCheck, nowSec = Date.now() / 1000): Verdict {
  if (!c.ok) return "unknown";
  if (!c.inKn) return "not_in_kn";
  if (c.lastTrade) {
    const days = (nowSec * 1000 - Date.parse(c.lastTrade + "T00:00:00Z")) / 86_400_000;
    if (days > config.ib.inactiveDays()) return "inactive";
  }
  return "ok";
}

export const checkLink = (email: string) => config.ib.checkUrlTemplate().replace("{email}", encodeURIComponent(email));
