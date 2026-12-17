/**
 * Lấy tín hiệu lệnh MT5 từ kênh Telegram đưa lên Lệnh Live.
 *
 * EA / bot MT5 của anh bắn lệnh vào kênh Telegram. Bot của web (được thêm làm quản trị viên kênh) đọc tin mới bằng
 * getUpdates, nhận ra dạng tin:
 *
 *   XAUUSD SELL LIMIT🛑          (hoặc "BUY STOP", "SELL NOW" = vào ngay)
 *   💠Entry vùng: 3694.00
 *   SL❌ 3709.00
 *   TP🔷 3664.00
 *   2026.12.17 - #11
 *
 * rồi tạo lệnh trong Lệnh Live (theo dõi bằng nến M1 của MT5 trên VPS như lệnh TradingView).
 * Tin có ảnh thì chữ nằm ở "caption" — đã xử lý.
 *
 * Cấu hình (Quản trị → Kết nối MT5): token bot (file telegram_signal_bot_token.txt, KHÔNG lưu lên D1), id kênh, bật/tắt.
 * Chưa nhập token riêng → dùng TELEGRAM_BOT_TOKEN.
 */
import fs from "node:fs";
import path from "node:path";
import { config, readSecret } from "../config.js";
import { readJson, writeJson } from "../lib/store.js";

export interface TgSignal {
  symbol: string;
  side: "BUY" | "SELL";
  kind: "LIMIT" | "STOP" | "NOW";
  entry: number;
  entry2: number | null;       // "Entry vùng: 3694 - 3698" → có 2 số
  sl: number;
  tps: number[];
  seq: string;                 // "#11"
  day: string;                 // "2026.12.17"
}

const toNum = (s: string) => Number(s.replace(/,/g, ""));
const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)`;      // "3,700.50" hoặc "3694.00" (nhánh có dấu phẩy phải đứng trước)

/** Đọc 1 tin → lệnh. Không phải tin lệnh → null. Tin giống lệnh nhưng sai số liệu → ném lỗi (để hiện lý do trong trang Quản trị). */
export function parseTgSignal(raw: string): TgSignal | null {
  const txt = (raw ?? "").normalize("NFC").replace(/<[^>]+>/g, " ");
  const head = txt.match(/\b([A-Z]{3,10}(?:\.[A-Za-z]+)?)\s+(BUY|SELL)\s+(LIMIT|STOP|NOW|MARKET)\b/i)
    ?? txt.match(/\b(BUY|SELL)\s+(LIMIT|STOP|NOW|MARKET)\b/i);
  if (!head) return null;
  const hasSym = head.length === 4;
  const symbol = (hasSym ? head[1] : "XAUUSD").toUpperCase();
  const side = (hasSym ? head[2] : head[1]).toUpperCase() as "BUY" | "SELL";
  const k = (hasSym ? head[3] : head[2]).toUpperCase();
  const kind = (k === "MARKET" ? "NOW" : k) as TgSignal["kind"];

  const ent = txt.match(new RegExp(String.raw`Entry[^\d\n]*${NUM}(?:\s*[-–—~/]\s*${NUM})?`, "i"));
  const sl = txt.match(new RegExp(String.raw`\bSL[^\d\n]*${NUM}`, "i"));
  const tps = [...txt.matchAll(new RegExp(String.raw`\bTP\d?\b[^\d\n]*${NUM}`, "gi"))].map((m) => toNum(m[1]));
  if (!ent || !sl || !tps.length) return null;       // chưa đủ Entry / SL / TP → không phải tin lệnh (vd tin cập nhật)
  const entry = toNum(ent[1]), entry2 = ent[2] ? toNum(ent[2]) : null, slv = toNum(sl[1]);
  if (![entry, slv, ...tps].every((x) => Number.isFinite(x) && x > 0)) throw new Error("số liệu Entry / SL / TP không đọc được");
  const buy = side === "BUY";
  const ok = tps.every((tp) => (buy ? slv < entry && entry < tp : tp < entry && entry < slv));
  if (!ok) throw new Error(`Entry/SL/TP không hợp lý cho lệnh ${side} (Entry ${entry}, SL ${slv}, TP ${tps.join("/")})`);
  const day = txt.match(/\b(\d{4}[./-]\d{2}[./-]\d{2})\b/)?.[1] ?? "";
  const seq = txt.match(/#\s*(\d+)/)?.[1] ?? "";
  return { symbol, side, kind, entry, entry2, sl: slv, tps, seq, day };
}

// ───────────────────────────── cấu hình + trạng thái ─────────────────────────────

const CFG_FILE = "mt5_feed.json";
const TOKEN_FILE = "telegram_signal_bot_token.txt";
const OFFSET_FILE = "mt5_feed_offset.json";
const MAX_AGE_SEC = 30 * 60;             // tin cũ hơn mức này (vd web tắt lâu) → bỏ, không theo dõi bằng giá hiện tại

export interface FeedConfig { enabled: boolean; chat_id: string }
export const feedConfig = (): FeedConfig => ({ enabled: false, chat_id: "", ...readJson<Partial<FeedConfig>>(CFG_FILE, {}) });
export const saveFeedConfig = (c: Partial<FeedConfig>) => writeJson(CFG_FILE, { ...feedConfig(), ...c });
export const feedToken = () => readSecret(TOKEN_FILE) || config.telegramToken();
export const feedTokenIsOwn = () => Boolean(readSecret(TOKEN_FILE));
export function saveFeedToken(token: string) {
  const file = path.join(config.dataDir, TOKEN_FILE);
  if (!token) { try { fs.unlinkSync(file); } catch { /* chưa có */ } return; }
  fs.writeFileSync(file, token + "\n", { encoding: "utf8", mode: 0o600 });
}

export interface FeedItem { ts: number; chat: string; chat_title: string; ok: boolean; note: string; text: string }
export const feedStatus = {
  running: false, bot: "", lastPoll: 0, lastErr: "" as string, received: 0, accepted: 0,
  recent: [] as FeedItem[], chats: new Map<string, string>(),    // id kênh → tên (các kênh bot đã thấy tin)
};
const push = (it: FeedItem) => { feedStatus.recent.unshift(it); if (feedStatus.recent.length > 40) feedStatus.recent.length = 40; };

const api = async <T>(token: string, method: string, body?: unknown, timeoutMs = 15_000): Promise<T> => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(timeoutMs),
  });
  const d = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!res.ok || !d.ok) throw new Error(d.description ?? `Telegram HTTP ${res.status}`);
  return d.result as T;
};

/** Kiểm tra token: trả tên bot, và báo nếu bot đang gắn webhook (sẽ không đọc được bằng getUpdates). */
export async function checkBot(token: string) {
  const me = await api<{ username: string; first_name: string }>(token, "getMe");
  const wh = await api<{ url?: string }>(token, "getWebhookInfo");
  return { username: me.username, name: me.first_name, webhook: wh.url ?? "" };
}

interface Update {
  update_id: number;
  channel_post?: Msg; message?: Msg;
}
interface Msg { message_id: number; date: number; text?: string; caption?: string; chat: { id: number; title?: string; username?: string; type: string } }

type Ingest = (s: TgSignal, meta: { uid: string; ts: number; raw: string }) => string;

async function handle(u: Update, ingest: Ingest) {
  const m = u.channel_post ?? u.message;
  if (!m) return;
  const chat = String(m.chat.id), title = m.chat.title ?? m.chat.username ?? chat;
  feedStatus.chats.set(chat, title);
  const cfg = feedConfig();
  if (!cfg.chat_id || cfg.chat_id !== chat) return;           // chỉ đọc đúng kênh đã chọn
  const text = m.text ?? m.caption ?? "";
  feedStatus.received++;
  const item = { ts: m.date, chat, chat_title: title, text: text.slice(0, 400) };
  let sig: TgSignal | null;
  try { sig = parseTgSignal(text); }
  catch (e) { push({ ...item, ok: false, note: `Bỏ qua: ${(e as Error).message}` }); return; }
  if (!sig) { push({ ...item, ok: false, note: "Không phải tin lệnh (thiếu Entry / SL / TP)" }); return; }
  if (Date.now() / 1000 - m.date > MAX_AGE_SEC) { push({ ...item, ok: false, note: "Bỏ qua: tin quá cũ (> 30 phút)" }); return; }
  const note = ingest(sig, { uid: `tg|${chat}|${m.message_id}`, ts: m.date, raw: text });
  feedStatus.accepted++;
  push({ ...item, ok: true, note });
}

/** Vòng đọc tin (long polling). Tự dừng chờ khi chưa bật / chưa có token / chưa chọn kênh. */
export function startTgFeed(ingest: Ingest) {
  let offset = readJson<{ offset?: number }>(OFFSET_FILE, {}).offset ?? 0;
  const loop = async () => {
    const cfg = feedConfig(), token = feedToken();
    if (!cfg.enabled || !token) { feedStatus.running = false; setTimeout(loop, 5000); return; }
    try {
      feedStatus.running = true;
      const ups = await api<Update[]>(token, "getUpdates", { offset, timeout: 25, allowed_updates: ["channel_post", "message"] }, 40_000);
      feedStatus.lastPoll = Date.now() / 1000;
      feedStatus.lastErr = "";
      for (const u of ups) {
        offset = u.update_id + 1;
        try { await handle(u, ingest); } catch (e) { feedStatus.lastErr = `xử lý tin: ${(e as Error).message}`; }
      }
      if (ups.length) writeJson(OFFSET_FILE, { offset });
      setTimeout(loop, ups.length ? 0 : 500);
    } catch (e) {
      feedStatus.lastErr = (e as Error).message;
      setTimeout(loop, 10_000);
    }
  };
  void loop();
}
