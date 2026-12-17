/**
 * Luồng duyệt khách:
 *   - Khách mới / khách gửi thông tin TK sàn / khách bị khóa đăng nhập lại
 *       api mode: tự kiểm tra → "Đã có" ở bất kỳ sàn nào (và còn giao dịch) → mở; không thì chờ + báo admin
 *       manual  : chờ + báo admin qua Telegram (kèm link Check link trên KN Portal)
 *   - api mode: kiểm tra lại định kỳ, rời hệ thống KN hoặc ngừng giao dịch quá IB_INACTIVE_DAYS ngày → khóa.
 */
import { config } from "../config.js";
import { db, type Account } from "../db/store.js";
import { telegramSendAdmin, telegramEscape as esc } from "../notify/telegram.js";
import { checkIb, checkLink, verdict, type IbCheck, type Verdict } from "./verifier.js";

const NOTIFY_GAP_MS = 10 * 60_000;
const lastNotify = new Map<string, number>();

export const LOCK_REASON: Record<Exclude<Verdict, "ok" | "unknown">, () => string> = {
  not_in_kn: () => "Không tìm thấy tài khoản sàn thuộc hệ thống KN",
  inactive: () => `Ngừng giao dịch quá ${config.ib.inactiveDays()} ngày`,
};

function ibFields(c: IbCheck): Partial<Record<keyof Account, unknown>> {
  const f: Partial<Record<keyof Account, unknown>> = { ib_checked_at: c.checkedAt, ib_check_json: JSON.stringify({ brokers: c.brokers, lastTrade: c.lastTrade }).slice(0, 20_000) };
  if (c.broker) f.ib_broker = c.broker;
  if (c.account) f.ib_account = c.account;
  if (c.staff) f.ib_staff = c.staff;
  if (c.lastTrade) f.ib_last_trade = c.lastTrade;
  return f;
}

function adminLink() {
  const base = config.publicUrl();
  return base ? `${base}/?page=admin` : "";
}

/** Báo admin có khách chờ duyệt (mỗi khách tối đa 1 tin / 10 phút). */
export function notifyPending(u: Account, why: string, force = false) {
  const key = u.username.toLowerCase();
  const last = lastNotify.get(key) ?? 0;
  if (!force && Date.now() - last < NOTIFY_GAP_MS) return;
  lastNotify.set(key, Date.now());
  const lines = [
    `🔔 <b>Khách chờ duyệt</b> — ${esc(why)}`,
    `👤 ${esc(u.full_name || u.username)}`,
    `✉️ <code>${esc(u.email ?? "")}</code>`,
  ];
  if (u.phone) lines.push(`📞 <code>${esc(u.phone)}</code>`);
  if (u.claim_broker || u.claim_account) lines.push(`🏦 ${esc(u.claim_broker || "?")} · TK <code>${esc(u.claim_account || "?")}</code>`);
  if (u.claim_note) lines.push(`📝 ${esc(u.claim_note)}`);
  if (u.lock_reason) lines.push(`⚠️ ${esc(u.lock_reason)}`);
  const buttons = [{ text: "🔎 Check link", url: checkLink(u.email ?? "") }];
  const admin = adminLink();
  if (admin) buttons.push({ text: "✅ Mở trang duyệt", url: admin });
  telegramSendAdmin(lines.join("\n"), buttons);
}

function notifyLocked(u: Account, reason: string) {
  telegramSendAdmin(`🔒 <b>Đã tự khóa</b> ${esc(u.full_name || u.username)} (<code>${esc(u.email ?? "")}</code>)\n${esc(reason)}`,
    [{ text: "🔎 Check link", url: checkLink(u.email ?? "") }]);
}

/**
 * Chạy khi khách mới đăng ký, gửi thông tin TK sàn, hoặc khách pending/locked đăng nhập lại.
 * Trả tài khoản sau khi cập nhật.
 */
export async function review(u: Account, why: "signup" | "claim" | "login"): Promise<Account> {
  if (u.status === "active" || u.status === "banned" || !u.email) return u;
  const whyText = why === "signup" ? "đăng ký mới" : why === "claim" ? "gửi thông tin TK sàn" : "đăng nhập lại";

  if (config.ib.mode() === "api") {
    const c = await checkIb(u.email, { broker: u.claim_broker, account: u.claim_account });
    const v = verdict(c);
    if (v === "ok") {
      await db.patchUser(u.username, { ...ibFields(c), status: "active", lock_reason: "", approved_by: "auto:api", approved_at: Date.now() / 1000 });
      // Chưa có hạn / đã hết hạn → cấp 1 kỳ khách IB. Còn hạn (vd khách bị khóa rồi quay lại) → giữ nguyên.
      if (!u.access_until || u.access_until < Date.now() / 1000) await db.grantAccess(u.username, "ib", config.access.days(), "auto:api", `${c.broker} ${c.account}`.trim());
      await db.log("auto:api", "approve", u.username, `${c.broker} ${c.account}`.trim());
      return (await db.getUser(u.username)) ?? u;
    }
    if (v !== "unknown") {
      // Không mở được: khách pending vẫn pending (chờ admin), khách locked vẫn locked với lý do mới.
      await db.patchUser(u.username, { ...ibFields(c), ...(u.status === "locked" ? { lock_reason: LOCK_REASON[v]() } : {}) });
    }
    const fresh = (await db.getUser(u.username)) ?? u;
    // Khách locked đăng nhập lại mà vẫn không đạt → không làm phiền admin (trừ khi khách chủ động gửi thông tin).
    if (fresh.status === "pending" || why === "claim") notifyPending(fresh, `${whyText}${v === "unknown" ? ` · API lỗi: ${c.error}` : v === "inactive" ? " · có TK nhưng ngừng GD" : " · API: chưa thấy trong hệ thống"}`);
    return fresh;
  }

  // manual
  if (why !== "login" || u.status === "pending") notifyPending(u, whyText, why === "claim");
  return u;
}

// ───────────────────────────── kiểm tra định kỳ (api mode) ─────────────────────────────

let running = false;

export async function recheckOnce(limit = 30) {
  if (config.ib.mode() !== "api" || running || !db.configured) return { checked: 0, locked: 0 };
  running = true;
  let checked = 0, locked = 0;
  try {
    const due = await db.usersForRecheck(Date.now() / 1000 - config.ib.recheckDays() * 86400, limit);
    for (const u of due) {
      const c = await checkIb(u.email!, { broker: u.ib_broker, account: u.ib_account });
      const v = verdict(c);
      if (v === "unknown") break;                    // API lỗi → dừng vòng này, không khóa nhầm ai
      checked++;
      if (v === "ok") {
        await db.patchUser(u.username, ibFields(c));
        // Khách IB còn giao dịch, sắp hết hạn (≤ 3 ngày) hoặc đã hết hạn → tự gia hạn 1 kỳ.
        if (u.access_kind === "ib" && (u.access_until ?? 0) < Date.now() / 1000 + 3 * 86400) {
          await db.grantAccess(u.username, "ib", config.access.days(), "auto:api", "Còn giao dịch");
          await db.log("auto:api", "renew", u.username, c.lastTrade ?? "");
        }
      }
      else {
        const reason = LOCK_REASON[v]();
        await db.patchUser(u.username, { ...ibFields(c), status: "locked", lock_reason: reason });
        await db.logoutAll(u.username);
        await db.log("auto:api", "lock", u.username, reason);
        notifyLocked(u, reason);
        locked++;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  } catch (e) {
    console.warn(`[ib] kiểm tra định kỳ: ${(e as Error).message}`);
  } finally {
    running = false;
  }
  if (checked) console.log(`[ib] kiểm tra lại ${checked} khách, khóa ${locked}`);
  return { checked, locked };
}

/** Mỗi giờ kiểm tra một nhóm khách đến hạn (chỉ khi IB_CHECK_MODE=api). */
export function startIbRecheck() {
  const tick = () => { void recheckOnce().finally(() => setTimeout(tick, 60 * 60_000)); };
  setTimeout(tick, 2 * 60_000);
}
