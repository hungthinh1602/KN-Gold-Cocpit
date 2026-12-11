/**
 * KN D1 proxy — Worker nhỏ đứng giữa server Buồng Lái Vàng (VPS) và Cloudflare D1.
 *
 * Chỉ một đường:  POST /batch   Authorization: Bearer <PROXY_SECRET>
 *   body: { "statements": [ { "sql": "...", "params": [..] }, ... ] }   (tối đa 100 câu)
 *   trả:  { "results": [ { "results": [rows], "changes": n }, ... ] }
 * Các câu trong 1 lần gọi chạy trong 1 giao dịch (D1 batch) — lỗi một câu thì bỏ cả nhóm.
 *
 * PROXY_SECRET đặt bằng:  npx wrangler secret put PROXY_SECRET
 */
const MAX_STATEMENTS = 100;
const MAX_BODY = 1_000_000;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function sameSecret(a, b) {
  // So sánh qua băm SHA-256 để thời gian không phụ thuộc nội dung.
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true });
    if (request.method !== "POST" || url.pathname !== "/batch") return json({ error: "not found" }, 404);

    const secret = env.PROXY_SECRET || "";
    const auth = request.headers.get("Authorization") || "";
    const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (secret.length < 24 || !(await sameSecret(given, secret))) return json({ error: "unauthorized" }, 401);

    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "body too large" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
    const list = Array.isArray(body?.statements) ? body.statements : null;
    if (!list || !list.length || list.length > MAX_STATEMENTS) return json({ error: `statements: 1–${MAX_STATEMENTS}` }, 400);

    try {
      const stmts = list.map((s) => {
        if (typeof s?.sql !== "string" || !s.sql.trim()) throw new Error("thiếu sql");
        const params = Array.isArray(s.params) ? s.params : [];
        return env.DB.prepare(s.sql).bind(...params);
      });
      const out = await env.DB.batch(stmts);
      return json({ results: out.map((r) => ({ results: r.results ?? [], changes: r.meta?.changes ?? 0 })) });
    } catch (e) {
      return json({ error: String(e?.message ?? e) }, 400);
    }
  },
};
