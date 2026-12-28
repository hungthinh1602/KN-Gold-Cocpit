/**
 * API chính (đều sau lớp đăng nhập):
 *   GET  /api/data                 vĩ mô: giá vàng, 5 yếu tố, điểm, lịch kinh tế, tin
 *   GET  /api/orders               Lệnh Live + trạng thái MT5
 *   GET  /api/stats?days=&mt5=     thống kê hiệu suất tín hiệu (days=0: tất cả; mt5=1: gồm lệnh MT5 cá nhân)
 *   POST /api/orders/clear-test    xóa lệnh test
 *   POST /api/orders/note          nhật ký: ghi chú cho 1 lệnh {id, note}
 *   GET  /api/ai/levels?tf=        vùng/mức của 1 khung cho cảnh báo giá chạm vùng
 *   POST /api/ai/note              Claude đẩy bài phân tích {ai_text, macro} (header X-AI-Key)
 */
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { aiKeyOk, viewerOf } from "../auth/auth.js";
import { writeJson } from "../lib/store.js";
import { macro } from "../macro/service.js";
import { clearTestOrders, ordersPayload, ordersStats, setOrderNote } from "../orders/service.js";
import { aiLevels, aiLive, aiPayload } from "../ai/service.js";
import { db } from "../db/store.js";

export const apiRouter = Router();

apiRouter.get("/data", (_req, res) => res.json(macro));

/** Lệnh Live dùng chung cho mọi người: khách chỉ xem, sửa / xóa chỉ admin. */
const adminOnly = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if ((await viewerOf(req)).admin) return next();
    res.status(403).json({ error: "Chỉ admin được sửa / xóa" });
  } catch (e) {
    next(e);
  }
};

apiRouter.get("/orders", async (req, res, next) => {
  try {
    res.json({ ...ordersPayload(), admin: (await viewerOf(req)).admin });
  } catch (e) {
    next(e);
  }
});

apiRouter.get("/stats", (req, res) => {
  const days = Math.max(0, Math.min(3650, Number(req.query.days ?? 0) || 0));
  res.json(ordersStats({ from: days ? Date.now() / 1000 - days * 86400 : 0, includeMt5: req.query.mt5 === "1" }));
});

apiRouter.post("/orders/clear-test", adminOnly, (_req, res) => {
  clearTestOrders();
  res.json({ ok: true });
});

apiRouter.post("/orders/note", adminOnly, express.json({ limit: "20kb" }), (req, res) => {
  const id = String(req.body?.id ?? "");
  if (!id) {
    res.status(400).json({ error: "thiếu id lệnh" });
    return;
  }
  if (!setOrderNote(id, String(req.body?.note ?? ""))) {
    res.status(404).json({ error: "không có lệnh này" });
    return;
  }
  res.json({ ok: true });
});

apiRouter.get("/ai/levels", (req, res) => res.json(aiLevels(String(req.query.tf ?? "H1").toUpperCase())));

apiRouter.get("/ai/live", async (req, res) => {
  try {
    res.json(await aiLive(String(req.query.tf ?? "M15").toUpperCase()));
  } catch (e) {
    res.json({ error: (e as Error).message });
  }
});

apiRouter.get("/ai", (req, res) => res.json(aiPayload(req.query.tf ? String(req.query.tf) : undefined)));

apiRouter.post("/ai/note", express.json({ limit: "200kb" }), (req, res) => {
  if (!aiKeyOk(req)) {
    res.status(401).json({ error: "sai khoá" });
    return;
  }
  const aiText = String(req.body?.ai_text ?? "");
  if (!aiText) {
    res.status(400).json({ error: "thiếu ai_text" });
    return;
  }
  const note = { ai_text: aiText, macro: String(req.body?.macro ?? ""), ts: Date.now() / 1000 };
  writeJson("ai_note.json", note);
  if (db.configured) void db.noteSave(note).catch((e) => console.warn(`[d1] AI note sync: ${(e as Error).message}`));
  res.json({ ok: true });
});
