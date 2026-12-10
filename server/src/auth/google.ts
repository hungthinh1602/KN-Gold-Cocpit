/**
 * Kiểm tra ID token của "Đăng nhập bằng Google" (Google Identity Services) — không cần thư viện ngoài.
 * Khóa công khai lấy từ https://www.googleapis.com/oauth2/v3/certs, nhớ theo Cache-Control.
 */
import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { config } from "../config.js";

const CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

interface Jwk extends JsonWebKey { kid?: string }
let cache: { keys: Jwk[]; until: number } | null = null;

async function keys(force = false): Promise<Jwk[]> {
  if (!force && cache && Date.now() < cache.until) return cache.keys;
  const res = await fetch(CERTS, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Không tải được khóa Google (${res.status})`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
  cache = { keys: body.keys ?? [], until: Date.now() + Math.min(maxAge, 86400) * 1000 };
  return cache.keys;
}

const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

export interface GoogleProfile { sub: string; email: string; name: string; picture: string }

export async function verifyGoogleIdToken(idToken: string): Promise<GoogleProfile> {
  const clientId = config.googleClientId();
  if (!clientId) throw new Error("Chưa cấu hình GOOGLE_CLIENT_ID");
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("Token Google không hợp lệ");
  const header = JSON.parse(b64(parts[0]).toString("utf8")) as { alg?: string; kid?: string };
  if (header.alg !== "RS256" || !header.kid) throw new Error("Token Google không hợp lệ");

  let jwk = (await keys()).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await keys(true)).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("Không tìm thấy khóa ký của Google");
  const ok = verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: "jwk" }), b64(parts[2]));
  if (!ok) throw new Error("Chữ ký token Google không đúng");

  const p = JSON.parse(b64(parts[1]).toString("utf8")) as Record<string, unknown>;
  const nowSec = Date.now() / 1000;
  const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
  if (!aud.includes(clientId)) throw new Error("Token Google không dành cho ứng dụng này");
  if (!ISSUERS.has(String(p.iss))) throw new Error("Token Google sai nơi phát hành");
  if (typeof p.exp !== "number" || p.exp < nowSec - 60) throw new Error("Token Google đã hết hạn, hãy thử lại");
  if (p.email_verified !== true && p.email_verified !== "true") throw new Error("Email Google chưa được xác minh");
  if (!p.sub || !p.email) throw new Error("Token Google thiếu thông tin");
  return { sub: String(p.sub), email: String(p.email).toLowerCase(), name: String(p.name ?? ""), picture: String(p.picture ?? "") };
}
