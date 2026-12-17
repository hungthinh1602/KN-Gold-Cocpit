/**
 * Kiểm tra bộ đọc tín hiệu MT5 từ kênh Telegram: đọc tin mẫu, giả lập getUpdates, ghép vào Lệnh Live.
 * Chạy: npm run test:feed -w server
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kn-feed-"));
Object.assign(process.env, { DATA_DIR: tmp, D1_MODE: "", TELEGRAM_BOT_TOKEN: "", GOLD_WEB_PASS: "" });

let fail = 0;
const check = (name: string, ok: boolean, info: unknown = "") => { if (!ok) fail++; console.log(`${ok ? "✅" : "❌"} ${name}${info !== "" ? " — " + (typeof info === "string" ? info : JSON.stringify(info)) : ""}`); };

const { parseTgSignal, feedStatus, saveFeedConfig, saveFeedToken } = await import("../src/orders/tgfeed.js");
const { ordersPayload, addTgSignal } = await import("../src/orders/service.js");

// 1. Tin mẫu giống kênh thật
const limit = parseTgSignal("XAUUSD SELL LIMIT🛑\n💠Entry vùng: 3694.00\n\nSL❌ 3709.00\nTP🔷 3664.00\n2026.12.17 - #11");
check("SELL LIMIT đọc đúng", limit?.side === "SELL" && limit.kind === "LIMIT" && limit.entry === 3694 && limit.sl === 3709 && limit.tps[0] === 3664 && limit.seq === "11" && limit.day === "2026.12.17", limit);
const now = parseTgSignal("XAUUSD SELL NOW🛑\n💠Entry vùng: 3679.67\n\nSL❌ 3694.71\nTP🔷 3649.71\n2026.12.17 - #12");
check("SELL NOW (vào ngay) đọc đúng", now?.kind === "NOW" && now.entry === 3679.67 && now.sl === 3694.71 && now.tps[0] === 3649.71 && now.seq === "12", now);
const buy = parseTgSignal("<b>XAUUSD BUY STOP</b>\nEntry: 3,700.50 - 3,702.00\nSL: 3,690\nTP1: 3,720\nTP2: 3,740\n2026.12.18 - #13");
check("BUY STOP, dấu phẩy ngàn, vùng 2 số, nhiều TP", buy?.kind === "STOP" && buy.entry === 3700.5 && buy.entry2 === 3702 && buy.sl === 3690 && buy.tps.join() === "3720,3740", buy);
check("tin thường không phải lệnh → null", parseTgSignal("Chúc cả nhà cuối tuần vui vẻ 🎉") === null);
check("tin cập nhật thiếu SL/TP → null", parseTgSignal("XAUUSD SELL LIMIT đã khớp") === null);
let err = "";
try { parseTgSignal("XAUUSD SELL LIMIT\nEntry 3694\nSL 3600\nTP 3664"); } catch (e) { err = (e as Error).message; }
check("SL nằm sai phía → báo lỗi, không tạo lệnh", err.includes("không hợp lý"), err);

// 2. Thêm vào Lệnh Live
let msg = addTgSignal(limit!, { uid: "tg|-100|1", ts: Date.now() / 1000, raw: "x" });
msg = addTgSignal(limit!, { uid: "tg|-100|1", ts: Date.now() / 1000, raw: "x" });
check("tin gửi lại không tạo lệnh trùng", msg.includes("bỏ qua"), msg);
addTgSignal(now!, { uid: "tg|-100|2", ts: Date.now() / 1000, raw: "y" });
const os2 = ordersPayload().orders;
const a = os2.find((o) => o.uid === "tg|-100|1")!, b = os2.find((o) => o.uid === "tg|-100|2")!;
check("LIMIT → chờ khớp, đúng Entry/SL/TP, nguồn tg", a.state === "pending" && a.src === "tg" && a.entries[0] === 3694 && a.sl === 3709 && a.tps[0] === 3664 && a.side === "SELL", [a.state, a.src]);
check("NOW → đã khớp ngay tại giá trong tin", b.state === "open" && b.filled[0] === true && b.entries[0] === 3679.67 && b.events.some((e) => e.code === "ENTRY1"), b.state);

// 3. Giả lập Telegram getUpdates (kênh có ảnh + caption, kênh khác, tin cũ, tin rác)
const chan = -1001234567890, other = -1009999999999;
const t0 = Math.floor(Date.now() / 1000);
const updates = [
  { update_id: 10, channel_post: { message_id: 101, date: t0, chat: { id: chan, title: "KN Trading - Private Signal", type: "channel" }, caption: "XAUUSD SELL LIMIT🛑\n💠Entry vùng: 3700.00\nSL❌ 3715.00\nTP🔷 3670.00\n2026.12.17 - #14" } },
  { update_id: 11, channel_post: { message_id: 102, date: t0, chat: { id: other, title: "Kênh khác", type: "channel" }, text: "XAUUSD BUY NOW\nEntry 3600\nSL 3590\nTP 3620" } },
  { update_id: 12, channel_post: { message_id: 103, date: t0 - 3 * 3600, chat: { id: chan, title: "KN Trading - Private Signal", type: "channel" }, text: "XAUUSD BUY NOW\nEntry 3600\nSL 3590\nTP 3620" } },
  { update_id: 13, channel_post: { message_id: 104, date: t0, chat: { id: chan, title: "KN Trading - Private Signal", type: "channel" }, text: "Chào cả nhà" } },
];
let served = false, polled = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://api.telegram.org/bot123456:TESTTOKENTESTTOKENTESTTOKENTESTTOKEN/getUpdates")) {
    polled++;
    const body = JSON.parse(String(init?.body));
    if (!served) { served = true; return new Response(JSON.stringify({ ok: true, result: updates })); }
    check("offset được nhớ (không đọc lại tin cũ)", body.offset === 14, body.offset);
    await new Promise((r) => setTimeout(r, 300));
    return new Response(JSON.stringify({ ok: true, result: [] }));
  }
  return realFetch(input as string, init);
}) as typeof fetch;

saveFeedToken("123456:TESTTOKENTESTTOKENTESTTOKENTESTTOKEN");
saveFeedConfig({ enabled: true, chat_id: String(chan) });
const { startOrders } = await import("../src/orders/service.js");
startOrders();
for (let i = 0; i < 100 && polled < 2; i++) await new Promise((r) => setTimeout(r, 100));
const all = ordersPayload().orders;
const got = all.find((o) => o.uid === `tg|${chan}|101`);
check("tin ảnh + caption trong kênh đã chọn → thành lệnh", Boolean(got) && got!.entries[0] === 3700 && got!.state === "pending", got?.state);
check("kênh khác / tin cũ / tin rác bị bỏ qua", !all.some((o) => o.uid === `tg|${other}|102` || o.uid === `tg|${chan}|103` || o.uid === `tg|${chan}|104`));
check("bot ghi nhận các kênh đã thấy (để admin bấm chọn)", feedStatus.chats.get(String(other)) === "Kênh khác" && feedStatus.chats.has(String(chan)));
check("danh sách tin gần đây có lý do bỏ qua", feedStatus.recent.some((r) => !r.ok && r.note.includes("quá cũ")) && feedStatus.recent.some((r) => !r.ok && r.note.includes("Không phải tin lệnh")), feedStatus.recent.map((r) => r.note));
check("đã đọc 3 tin của kênh chọn, nhận 1 lệnh", feedStatus.received === 3 && feedStatus.accepted === 1, [feedStatus.received, feedStatus.accepted]);
check("token lưu vào file trên máy chủ", fs.readFileSync(path.join(tmp, "telegram_signal_bot_token.txt"), "utf8").startsWith("123456:"));

console.log(fail ? `\n❌ ${fail} lỗi` : "\n✅ Tất cả đều đạt");
process.exit(fail ? 1 : 0);
