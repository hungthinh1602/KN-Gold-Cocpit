/**
 * Hạn dùng: thông báo Telegram cho admin (khách xin gia hạn, thanh toán mới) + tin tổng hợp hằng ngày.
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { db, type Account } from "../db/store.js";
import { telegramSendAdmin, telegramEscape as esc } from "../notify/telegram.js";

const KIND_LABEL: Record<string, string> = { ib: "Khách IB", manual: "Khách ngoài", paid: "Mua gói", staff: "Admin", "": "Chưa phân loại" };
export const kindLabel = (k: string | null | undefined) => KIND_LABEL[k ?? ""] ?? String(k);

const vnDate = (sec: number | null | undefined) => (sec ? new Date(sec * 1000).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");

function adminButton(view: string) {
  const base = config.publicUrl();
  return base ? [{ text: "⚙ Mở trang quản trị", url: `${base}/?page=admin&view=${view}` }] : [];
}

export function notifyRenewRequest(u: Account) {
  telegramSendAdmin([
    `🔁 <b>Khách xin gia hạn</b> · ${esc(kindLabel(u.access_kind))}`,
    `👤 ${esc(u.full_name || u.username)}`,
    `✉️ <code>${esc(u.email ?? "")}</code>`,
    `⏳ Hạn: ${vnDate(u.access_until)}`,
    u.ib_broker ? `🏦 ${esc(u.ib_broker)} · TK <code>${esc(u.ib_account || "?")}</code>${u.ib_last_trade ? ` · GD cuối ${esc(u.ib_last_trade)}` : ""}` : "",
  ].filter(Boolean).join("\n"), adminButton("renew"));
}

export function notifyPayment(u: Account | null, p: { payment_id: string; tier: string; amount_vnd: number; method: string; days: number }) {
  telegramSendAdmin([
    `💳 <b>Yêu cầu thanh toán</b> <code>${esc(p.payment_id)}</code>`,
    `👤 ${esc(u?.full_name || u?.username || "?")} · <code>${esc(u?.email ?? "")}</code>`,
    `📦 ${esc(p.tier)} · ${p.days} ngày · <b>${new Intl.NumberFormat("vi-VN").format(p.amount_vnd)} đ</b> · ${esc(p.method)}`,
    `Đối soát sao kê theo nội dung <code>${esc(p.payment_id)}</code> rồi bấm Xác nhận.`,
  ].join("\n"), adminButton("payments"));
}

/** Tin tổng hợp: ai sắp hết hạn, ai vừa hết hạn, ai đang xin gia hạn. Không có gì → không gửi. */
export async function sendDigest(force = false) {
  const d = await db.expiryDigest(config.access.warnDays());
  if (!force && !d.soon.length && !d.expired.length && !d.renew.length) return false;
  const line = (u: { full_name: string; username: string; email: string | null; access_kind: string; access_until: number | null }) =>
    `• ${esc(u.full_name || u.username)} (<code>${esc(u.email ?? "")}</code>) · ${esc(kindLabel(u.access_kind))} · ${vnDate(u.access_until)}`;
  const parts = [`📅 <b>Hạn dùng hôm nay</b>`];
  if (d.renew.length) parts.push(`\n🔁 <b>Đang xin gia hạn (${d.renew.length})</b>`, ...d.renew.slice(0, 20).map(line));
  if (d.soon.length) parts.push(`\n⏳ <b>Hết hạn trong ${config.access.warnDays()} ngày (${d.soon.length})</b>`, ...d.soon.slice(0, 20).map(line));
  if (d.expired.length) parts.push(`\n⛔ <b>Vừa hết hạn (${d.expired.length})</b>`, ...d.expired.slice(0, 20).map(line));
  if (parts.length === 1) parts.push("Không có khách nào sắp hết hạn.");
  telegramSendAdmin(parts.join("\n").slice(0, 3900), adminButton("access"));
  return true;
}

/** Mỗi 10 phút kiểm tra: tới giờ DAILY_DIGEST_HOUR (giờ VN) và hôm nay chưa gửi → gửi. */
export function startAccessDigest() {
  const stamp = path.join(config.dataDir, "access_digest_day.txt");
  const tick = async () => {
    const hour = config.access.digestHour();
    if (hour < 0 || !db.configured || !db.ready) return;
    const vn = new Date(Date.now() + 7 * 3600_000);
    const today = vn.toISOString().slice(0, 10);
    if (vn.getUTCHours() < hour) return;
    let last = "";
    try { last = fs.readFileSync(stamp, "utf8").trim(); } catch { /* chưa có */ }
    if (last === today) return;
    fs.writeFileSync(stamp, today);
    await sendDigest();
  };
  setInterval(() => { void tick().catch((e) => console.warn(`[access] tin tổng hợp: ${(e as Error).message}`)); }, 10 * 60_000);
}
