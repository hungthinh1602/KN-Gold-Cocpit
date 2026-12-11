/**
 * Kết nối Cloudflare D1. Ba cách (biến D1_MODE):
 *   worker  (khuyên dùng) — gọi Worker nhỏ trong cloudflare/d1-proxy, có khóa bí mật:
 *           D1_WORKER_URL, D1_WORKER_SECRET
 *   rest    — gọi thẳng REST API của Cloudflare (bị giới hạn tốc độ chung của API, hợp để thử/ quản trị):
 *           CF_ACCOUNT_ID, CF_D1_DATABASE_ID, CF_API_TOKEN
 *   local   — file SQLite trên máy (node:sqlite) để chạy dev / kiểm tra, không cần Cloudflare:
 *           D1_LOCAL_FILE (mặc định DATA_DIR/local-d1.sqlite)
 * Không đặt D1_MODE → coi như chưa cấu hình DB (dashboard vẫn chạy chế độ dev, không có tài khoản).
 */
import path from "node:path";
import { createRequire } from "node:module";
import { config } from "../config.js";

export type SqlValue = string | number | null;
export interface Stmt { sql: string; params?: SqlValue[] }
export interface StmtResult<T = Record<string, unknown>> { results: T[]; changes: number }

interface Driver {
  batch(stmts: Stmt[]): Promise<StmtResult[]>;
}

const TIMEOUT_MS = 15_000;

const clean = (params: unknown[] = []): SqlValue[] => params.map((p) => {
  if (p === undefined || p === null) return null;
  if (typeof p === "boolean") return p ? 1 : 0;
  if (typeof p === "number") return Number.isFinite(p) ? p : null;
  return String(p);
});

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let data: unknown;
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 300) }; }
  if (!res.ok) {
    const d = data as { error?: string; errors?: { message?: string }[] };
    throw new Error(`D1 HTTP ${res.status}: ${d.error ?? d.errors?.map((e) => e.message).join("; ") ?? res.statusText}`);
  }
  return data;
}

/** Worker trong cloudflare/d1-proxy: POST /batch { statements } → { results: [{ results, changes }] } */
function workerDriver(url: string, secret: string): Driver {
  const base = url.replace(/\/+$/, "");
  return {
    async batch(stmts) {
      const data = await postJson(`${base}/batch`, { Authorization: `Bearer ${secret}` }, { statements: stmts }) as { results?: StmtResult[]; error?: string };
      if (!Array.isArray(data.results)) throw new Error(`D1 worker: ${data.error ?? "phản hồi không hợp lệ"}`);
      return data.results;
    },
  };
}

/** REST API của Cloudflare: mỗi câu một request (REST không gộp được nhiều câu có tham số). */
function restDriver(account: string, database: string, token: string): Driver {
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;
  return {
    async batch(stmts) {
      const out: StmtResult[] = [];
      for (const s of stmts) {
        const data = await postJson(url, { Authorization: `Bearer ${token}` }, { sql: s.sql, params: s.params ?? [] }) as
          { success?: boolean; errors?: { message?: string }[]; result?: { results?: Record<string, unknown>[]; meta?: { changes?: number } }[] };
        if (!data.success) throw new Error(`D1 REST: ${data.errors?.map((e) => e.message).join("; ") ?? "lỗi"}`);
        const r = data.result?.[0];
        out.push({ results: r?.results ?? [], changes: r?.meta?.changes ?? 0 });
      }
      return out;
    },
  };
}

/** SQLite cục bộ (node:sqlite, Node ≥ 22.5) — cùng cú pháp với D1. */
function localDriver(file: string): Driver {
  const require = createRequire(import.meta.url);
  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;");
  return {
    async batch(stmts) {
      const out: StmtResult[] = [];
      db.exec("BEGIN");
      try {
        for (const s of stmts) {
          const st = db.prepare(s.sql);
          const params = s.params ?? [];
          if (/^\s*(select|with|pragma)\b/i.test(s.sql) || /\breturning\b/i.test(s.sql)) {
            out.push({ results: st.all(...params) as Record<string, unknown>[], changes: 0 });
          } else {
            const r = st.run(...params);
            out.push({ results: [], changes: Number(r.changes) });
          }
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return out;
    },
  };
}

function makeDriver(): Driver | null {
  const mode = config.d1.mode();
  if (mode === "worker") {
    const url = config.d1.workerUrl(), secret = config.d1.workerSecret();
    return url && secret ? workerDriver(url, secret) : null;
  }
  if (mode === "rest") {
    const a = config.d1.accountId(), d = config.d1.databaseId(), t = config.d1.apiToken();
    return a && d && t ? restDriver(a, d, t) : null;
  }
  if (mode === "local") return localDriver(config.d1.localFile() || path.join(config.dataDir, "local-d1.sqlite"));
  return null;
}

class D1 {
  private driver: Driver | null | undefined;

  private get d(): Driver | null {
    if (this.driver === undefined) this.driver = makeDriver();
    return this.driver;
  }
  get configured() { return Boolean(this.d); }
  get mode() { return config.d1.mode() || "off"; }

  /** Chạy nhiều câu trong 1 lần gọi (worker/local: 1 giao dịch — lỗi một câu thì bỏ cả nhóm). */
  async batch(stmts: Stmt[]): Promise<StmtResult[]> {
    if (!this.d) throw new Error("Chưa cấu hình Cloudflare D1 (D1_MODE)");
    if (!stmts.length) return [];
    return this.d.batch(stmts.map((s) => ({ sql: s.sql, params: clean(s.params) })));
  }
  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    return (await this.batch([{ sql, params: clean(params) }]))[0].results as T[];
  }
  async first<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | null> {
    return (await this.all<T>(sql, ...params))[0] ?? null;
  }
  async run(sql: string, ...params: unknown[]): Promise<number> {
    return (await this.batch([{ sql, params: clean(params) }]))[0].changes;
  }
}

export const d1 = new D1();
