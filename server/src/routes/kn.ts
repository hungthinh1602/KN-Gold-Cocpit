/** KN Signal: ghi lên Lệnh Live và chuyển nguyên văn vào nhóm Telegram. Tin đóng lệnh chỉ ghi web. */
import { config, readSecret } from "../config.js";
import { telegramEscape, telegramSend } from "../notify/telegram.js";
import { knWeb } from "./kn-web.js";

const seen = new Map<string, number>();   // nội dung tin -> giờ nhận (chặn tin trùng trong 10 phút)

/** Trả thông báo nếu là tin KN Signal, null nếu không phải. */
export function knForward(raw: string): string | null {
  let text = raw;
  try {
    const j = JSON.parse(raw) as { text?: unknown };
    if (typeof j?.text === "string") text = j.text;
  } catch { /* tin chữ thường */ }
  text = text.trim();
  if (!/^(\u{1F9EA} TEST\r?\n)?KN Signal - /u.test(text)) return null;
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > 600_000) seen.delete(k);
  if (seen.has(text)) return "tin KN trùng - bỏ qua";
  try { knWeb(text); } catch (e) { console.warn(`[kn] không ghi được lên web: ${(e as Error).message}`); }
  if (text.includes("\u{1F3C1}")) { seen.set(text, now); return "đã ghi đóng lệnh lên web"; }
  const chat = readSecret("kn_chat_id.txt");
  if (!chat || !config.telegramToken()) throw new Error("chưa có token bot hoặc chat id cho KN Signal");
  seen.set(text, now);
  telegramSend(telegramEscape(text), [chat]);
  return "đã chuyển tin KN Signal vào Telegram";
}
