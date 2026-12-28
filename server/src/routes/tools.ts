/**
 * Công cụ chart (sau lớp đăng nhập):
 *   GET  /api/alerts                cảnh báo giá đang chờ + các lần đã chạm gần đây + giá hiện tại
 *   POST /api/alerts                thêm {price, note}
 *   POST /api/alerts/update         sửa {id, price?, note?}
 *   POST /api/alerts/delete         xoá {id}
 *   GET  /api/drawings              hình vẽ tay
 *   POST /api/drawings              thêm {kind: "hline", price} | {kind: "box", t1, t2, p1, p2}
 *   POST /api/drawings/update       sửa {id, price?, note?}
 *   POST /api/drawings/delete       xoá {id} (id = "all" → xoá hết)
 */
import express, { Router, type Request, type Response } from "express";
import {
  addAlert, addDrawing, alertsPayload, deleteAlert, deleteDrawing, drawingsPayload, updateAlert, updateDrawing,
} from "../tools/service.js";
import { viewerOf } from "../auth/auth.js";

export const toolsRouter = Router();
const json = express.json({ limit: "10kb" });

/** Bọc xử lý: lỗi dữ liệu → 400, không thấy → 404. */
const handle = (fn: (body: Record<string, unknown>, owner: string) => unknown) => async (req: Request, res: Response) => {
  try {
    const { owner } = await viewerOf(req);
    const out = await fn((req.body ?? {}) as Record<string, unknown>, owner);
    if (out === false) res.status(404).json({ error: "không tìm thấy" });
    else res.json({ ok: true, item: out === true ? undefined : out });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
};

const view = (fn: (owner: string) => object) => async (req: Request, res: Response) => {
  try {
    const v = await viewerOf(req);
    res.json({ ...fn(v.owner), admin: v.admin });
  } catch (e) {
    res.status(503).json({ error: (e as Error).message });
  }
};

toolsRouter.get("/alerts", view((o) => alertsPayload(o)));
toolsRouter.post("/alerts", json, handle((b, o) => addAlert(o, b.price, b.note)));
toolsRouter.post("/alerts/update", json, handle((b, o) => updateAlert(o, String(b.id ?? ""), { price: b.price, note: b.note })));
toolsRouter.post("/alerts/delete", json, handle((b, o) => deleteAlert(o, String(b.id ?? ""))));

toolsRouter.get("/drawings", view((o) => drawingsPayload(o)));
toolsRouter.post("/drawings", json, handle((b, o) => addDrawing(o, b)));
toolsRouter.post("/drawings/update", json, handle((b, o) => updateDrawing(o, String(b.id ?? ""), { price: b.price, note: b.note })));
toolsRouter.post("/drawings/delete", json, handle((b, o) => deleteDrawing(o, String(b.id ?? ""))));
