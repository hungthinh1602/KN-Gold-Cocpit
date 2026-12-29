/** KN Signal -> Lệnh Live: mỗi mã #ddMM-HHmm là một lệnh, tính theo TP (không theo mốc pip). */
import { vnStamp } from "../lib/time.js";
import { orderEvent } from "../orders/engine.js";
import { knOrders, knSave } from "../orders/service.js";
import type { Order } from "../orders/types.js";

const PIP = 0.1;
type Kind = "new" | "entry" | "tp" | "sl" | "close" | "cancel";
interface Msg {
  symbol: string; tf: string; side: "BUY" | "SELL"; test: boolean; uid: string; kind: Kind;
  price?: number | null; k?: number; entry?: number; sl?: number; tps?: number[]; at?: number;
}
const early = new Map<string, Msg[]>();   // uid -> tin đến trước tin đặt lệnh (giữ 10 phút)

const f2 = (x: number) => x.toFixed(2);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Đọc 1 tin của chỉ báo. Trả null nếu tin không liên quan tới web. */
export function knParse(raw: string): Msg | null {
  let text = raw.trim();
  const test = /^\u{1F9EA} TEST\r?\n/u.test(text);
  if (test) text = text.replace(/^.*\r?\n/, "");
  const lines = text.split(/\r?\n/);
  const head = lines[0].match(/^KN Signal - (\S+) : (\S+) #([\d-]+)/);
  const side = (lines[1] || "").match(/LIMIT (BUY|SELL)/)?.[1] as "BUY" | "SELL" | undefined;
  if (!head || !side) return null;
  const [, symbol, tf, code] = head;
  const m = { symbol, tf, side, test, uid: `KN|${symbol}|${tf}|${test ? "T|" : ""}${side}|${code}` };
  const num = (re: RegExp) => { const x = text.match(re); return x ? Number(x[1]) : null; };
  let x: RegExpMatchArray | null;
  if (text.includes("\u{1F3C1}")) return { ...m, kind: "close", price: num(/= ([\d.]+)/) };
  if (text.includes("\u{1F4CD}")) return null;            // tới vùng chờ: chưa có lệnh
  const entry = num(/\u{1F3AF} Entry = ([\d.]+)/u);
  const sl = num(/⛔ SL = ([\d.]+)/);
  const tps = [...text.matchAll(/^TP(\d+) = ([\d.]+)/gm)].map((t) => Number(t[2]));
  if (entry != null && sl != null && tps.length) return { ...m, kind: "new", entry, sl, tps };
  if (/(Khớp Entry|Entry filled) = /.test(text)) return { ...m, kind: "entry" };
  if ((x = text.match(/(?:Đạt TP|Reached TP)(\d+) = ([\d.]+)/))) return { ...m, kind: "tp", k: Number(x[1]), price: Number(x[2]) };
  if (text.includes("✖")) return { ...m, kind: "cancel" };
  if (sl != null) return { ...m, kind: "sl", price: sl };
  return null;
}

/** Áp 1 sự kiện vào lệnh. Trả true nếu lệnh đổi. */
function apply(o: Order, ev: Msg): boolean {
  if (o.state !== "pending" && o.state !== "open") return false;
  const entry = o.entries[0];
  const pips = (px: number) => r1(((px - entry) * (o.side === "BUY" ? 1 : -1)) / PIP);
  const fill = () => {
    if (o.filled[0]) return false;
    o.filled[0] = true;
    o.state = "open";
    orderEvent(o, "ENTRY1", `🎯 Khớp Entry ${f2(entry)}`, entry);
    return true;
  };
  if (ev.kind === "entry") return fill();
  if (ev.kind === "cancel") {
    if ((o.state as string) !== "pending") return false;
    o.state = "cancelled";
    o.result = "cancel";
    orderEvent(o, "CANCEL", "⛔ Hủy");
    return true;
  }
  fill();
  if (ev.kind === "tp") {
    if (ev.k! <= o.tp_hit) return false;
    o.tp_hit = Math.min(ev.k!, o.tps.length);
    o.win = true;
    o.win_pip = pips(ev.price!);
    o.mfe = Math.max(o.mfe, o.win_pip);
    if (o.tp_hit >= o.tps.length) {
      o.state = "closed";
      o.result = "win";
      o.close_pip = o.win_pip;
      orderEvent(o, "TP", `✅ Đạt TP${o.tp_hit} - Đóng lệnh`, ev.price!);
    } else {
      orderEvent(o, `TP${o.tp_hit}`, `✅ Đạt TP${o.tp_hit} ${f2(ev.price!)} (+${o.win_pip.toFixed(0)} pip)`, ev.price!);
    }
    return true;
  }
  // close = chạm SL sau khi đã đạt TP; sl = chạm SL (đã đạt TP thì vẫn là thắng)
  o.state = "closed";
  if (o.tp_hit > 0) {
    o.result = "win";
    o.close_pip = o.win_pip ?? null;
    orderEvent(o, "CLOSE", `🏁 Đóng lệnh - đạt TP${o.tp_hit}`, ev.price ?? null);
  } else {
    o.result = "loss";
    o.close_pip = pips(ev.price ?? o.sl!);
    orderEvent(o, ev.kind === "sl" ? "SL" : "CLOSE", "❌ Dính SL - Đóng lệnh", ev.price ?? null);
  }
  return true;
}

const rank: Record<Kind, number> = { new: 0, entry: 0, tp: 1, sl: 2, close: 2, cancel: 3 };

/** Ghi 1 tin KN lên Lệnh Live. */
export function knWeb(raw: string) {
  const m = knParse(raw);
  if (!m) return;
  const now = Date.now() / 1000;
  for (const [k, q] of early) if (now - q[0].at! > 600) early.delete(k);
  const cur = knOrders.find((o) => o.uid === m.uid);
  if (m.kind === "new") {
    if (cur) return;
    const o: Order = {
      id: `${vnStamp()}-${knOrders.length % 1000}`, indi: "KN Signal", side: m.side, tf: m.tf, symbol: m.symbol, test: m.test,
      entries: [m.entry!], filled: [false], sl: m.sl!, tps: m.tps!, pip: PIP,
      recv_ts: now, raw: raw.slice(0, 1000), state: "pending", fill_bar_t: null, last_t: null,
      tp_hit: 0, pip50: false, pip100: false, mfe: 0, mae: 0, cur_pip: null, result: null, close_pip: null,
      events: [], status: "", status_text: "", feed: "tv", uid: m.uid, ms: [], kn: true,
    };
    orderEvent(o, "NEW", "⏳ Chờ khớp Entry");
    knOrders.push(o);
    const q = early.get(m.uid) ?? [];
    early.delete(m.uid);
    q.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.k ?? 0) - (b.k ?? 0)).forEach((ev) => apply(o, ev));
    knSave();
    return;
  }
  if (cur) {
    if (apply(cur, m)) knSave();
    return;
  }
  const q = early.get(m.uid) ?? [];
  q.push({ ...m, at: now });
  early.set(m.uid, q);
}
