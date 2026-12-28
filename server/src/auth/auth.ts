/**
 * Khoá web:
 *   - Tài khoản thành viên (Cloudflare D1): chỉ tài khoản "active", còn hạn dùng và không còn phải đổi mật khẩu tạm mới vào được dashboard.
 *     Tài khoản pending / locked / hết hạn / phải đổi mật khẩu → chuyển về /auth (màn hình chờ duyệt / hết hạn / đổi mật khẩu).
 *   - Mật khẩu chung (web_password.txt / GOLD_WEB_PASS): cửa vào dự phòng cho admin, cookie nhớ 30 ngày.
 *   - Không có DB lẫn mật khẩu chung → mở tự do (máy dev).
 * Riêng /api/ai* chấp nhận header X-AI-Key (khóa đẩy bài phân tích từ chat).
 */
import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { db, hasAccess, sessionCookie, type Session } from "../db/store.js";
import { LOGIN_PAGE } from "./loginPage.js";
import { ACCOUNT_PAGE } from "./accountPage.js";

const COOKIE = "kn_auth";
const DAYS = 30;

const token = (pw: string) => crypto.createHash("sha256").update("kn-gold|" + pw).digest("hex");

function cookieOf(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

export function aiKeyOk(req: Request): boolean {
  const key = config.aiPushKey();
  // originalUrl: đường dẫn đầy đủ (trong router /api thì req.path đã bị cắt mất "/api")
  return Boolean(key) && req.originalUrl.startsWith("/api/ai") && req.get("X-AI-Key") === key;
}

/** Phiên thành viên của request (kể cả pending/locked), null nếu chưa đăng nhập. */
export async function sessionOf(req: Request): Promise<Session | null> {
  const t = cookieOf(req, sessionCookie);
  return t ? db.session(t) : null;
}

/** Phiên đủ điều kiện vào dashboard: đã duyệt, không còn mật khẩu tạm, còn hạn dùng. */
export const sessionUsable = (s: Session | null) => Boolean(s && s.status === "active" && !s.must_change_password && hasAccess(s));

export async function isAuthed(req: Request): Promise<boolean> {
  const pw = config.webPassword();
  if (aiKeyOk(req)) return true;
  if (!pw && !db.configured) return true;
  if (pw && cookieOf(req, COOKIE) === token(pw)) return true;
  return sessionUsable(await sessionOf(req));
}

/**
 * Người đang dùng công cụ chart. owner "" = đồ của KN (admin / mật khẩu chung / máy dev);
 * khách: owner = tên đăng nhập, chỉ sửa được đồ của mình.
 */
export async function viewerOf(req: Request): Promise<{ admin: boolean; owner: string }> {
  const pw = config.webPassword();
  const admin = { admin: true, owner: "" };
  if (pw && cookieOf(req, COOKIE) === token(pw)) return admin;
  const s = await sessionOf(req);
  if (s && sessionUsable(s)) return s.role === "admin" ? admin : { admin: false, owner: s.username };
  if (!pw && !db.configured) return admin;
  return { admin: false, owner: "?" };                          // không xác định được → không thấy, không sửa đồ của ai
}

const loginHtml = (err = "") => LOGIN_PAGE.replace("__ERR__", err ? `<div class="err">${err}</div>` : "");

/** Middleware: chặn khi chưa đăng nhập (API trả 401, trang chủ "/" chuyển sang trang giới thiệu, trang khác trả form đăng nhập). */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  void isAuthed(req).then((ok) => {
    if (ok) return next();
    void sessionOf(req).then((s) => {
      if (req.path.startsWith("/api/")) {
        if (db.configured && !db.ready) return res.status(503).json({ error: db.error });
        if (s) {
          const expired = s.status === "active" && !s.must_change_password && !hasAccess(s);
          return res.status(403).json({
            error: s.must_change_password ? "Cần đổi mật khẩu trước khi tiếp tục" : expired ? "Tài khoản đã hết hạn sử dụng" : s.status === "pending" ? "Tài khoản đang chờ duyệt" : "Tài khoản đã bị khóa",
            status: s.status, must_change_password: s.must_change_password, expired, access_kind: s.access_kind,
          });
        }
        return res.status(401).json({ error: "Chưa đăng nhập" });
      }
      if (s) return res.redirect(302, "/auth");                                      // đã đăng nhập nhưng chưa được vào → màn hình chờ / đổi mật khẩu
      if (req.method === "GET" && req.path === "/") return res.redirect(302, "/gioi-thieu");   // khách lạ → trang giới thiệu
      if (db.configured) return res.redirect(302, "/auth");
      res.type("html").send(loginHtml());
    }).catch(next);
  }).catch(next);
}

export function accountPage(_req: Request, res: Response) { res.type("html").send(ACCOUNT_PAGE); }

/**
 * GET /dang-nhap — cửa vào bằng mật khẩu chung (web_password.txt / GOLD_WEB_PASS), giữ làm đường dự phòng cho admin
 * kể cả khi đã bật tài khoản thành viên. Không có mật khẩu chung → chuyển sang /auth.
 */
export function sharedLoginPage(_req: Request, res: Response) {
  if (config.webPassword()) res.type("html").send(loginHtml());
  else res.redirect(302, db.configured ? "/auth" : "/");
}

/** POST /login — form đăng nhập. Sai mật khẩu chờ 1.5s (chống dò). */
export async function loginHandler(req: Request, res: Response) {
  const pw = config.webPassword();
  if (pw && req.body?.pw === pw) {
    res.setHeader("Set-Cookie", `${COOKIE}=${token(pw)}; Max-Age=${DAYS * 86400}; Path=/; HttpOnly; SameSite=Lax`);
    res.redirect(303, "/");
    return;
  }
  await new Promise((r) => setTimeout(r, 1500));
  res.status(401).type("html").send(loginHtml("Sai mật khẩu"));
}
