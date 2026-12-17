/**
 * Lược đồ Cloudflare D1 (SQLite). Server tự chạy các câu lệnh này khi kết nối (IF NOT EXISTS → chạy lại không sao).
 * Bản SQL tương ứng để chạy tay bằng wrangler: cloudflare/d1-proxy/schema.sql (sinh bằng `npm run d1:schema -w server`).
 *
 * Thời gian lưu dạng số giây Unix (REAL), giống bản Mongo/Python cũ.
 */
export const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY COLLATE NOCASE,
  email TEXT COLLATE NOCASE,
  full_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  google_sub TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'pending',
  lock_reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'register',
  vip_tier TEXT NOT NULL DEFAULT 'free',
  vip_expiry REAL,
  ib_exempt INTEGER NOT NULL DEFAULT 0,
  ib_broker TEXT NOT NULL DEFAULT '',
  ib_account TEXT NOT NULL DEFAULT '',
  ib_staff TEXT NOT NULL DEFAULT '',
  ib_last_trade TEXT NOT NULL DEFAULT '',
  ib_checked_at REAL,
  ib_check_json TEXT NOT NULL DEFAULT '',
  claim_broker TEXT NOT NULL DEFAULT '',
  claim_account TEXT NOT NULL DEFAULT '',
  claim_note TEXT NOT NULL DEFAULT '',
  claim_at REAL,
  admin_note TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '',
  approved_at REAL,
  last_login_at REAL,
  access_kind TEXT NOT NULL DEFAULT '',
  access_until REAL,
  renew_requested_at REAL,
  extra TEXT NOT NULL DEFAULT '{}',
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL AND email <> ''`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub) WHERE google_sub IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS users_status ON users(status)`,
  `CREATE INDEX IF NOT EXISTS users_created ON users(created_at)`,

  `CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE,
  expires REAL NOT NULL,
  created_at REAL NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(username)`,
  `CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires)`,

  `CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  recv_ts REAL,
  state TEXT,
  result TEXT,
  test INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS orders_recv ON orders(recv_ts)`,

  `CREATE TABLE IF NOT EXISTS ai_notes (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  ts REAL
)`,
  `CREATE TABLE IF NOT EXISTS ai_notes_archive (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL,
  data TEXT NOT NULL
)`,

  `CREATE TABLE IF NOT EXISTS vip_payments (
  payment_id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE,
  plan TEXT NOT NULL,
  tier TEXT NOT NULL,
  days INTEGER NOT NULL,
  amount_vnd INTEGER NOT NULL,
  method TEXT NOT NULL,
  tx_hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL,
  updated_at REAL
)`,
  `CREATE INDEX IF NOT EXISTS vip_payments_user ON vip_payments(username)`,
  `CREATE INDEX IF NOT EXISTS vip_payments_created ON vip_payments(created_at)`,

  `CREATE TABLE IF NOT EXISTS permissions (
  username TEXT PRIMARY KEY COLLATE NOCASE,
  data TEXT NOT NULL,
  updated_at REAL
)`,
  `CREATE TABLE IF NOT EXISTS webhook_configs (
  name TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at REAL
)`,
  `CREATE TABLE IF NOT EXISTS ib_configs (
  ib_code TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at REAL,
  updated_at REAL
)`,

  `CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
)`,
  `CREATE INDEX IF NOT EXISTS admin_log_ts ON admin_log(ts)`,

  // Lịch sử cấp / gia hạn quyền dùng (mỗi lần duyệt, gia hạn, xác nhận thanh toán = 1 dòng).
  `CREATE TABLE IF NOT EXISTS access_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE,
  kind TEXT NOT NULL,
  days INTEGER NOT NULL,
  from_ts REAL NOT NULL,
  until_ts REAL NOT NULL,
  source TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS access_grants_user ON access_grants(username)`,

  // Gói bán cho khách ngoài — admin sửa trong trang Quản trị.
  `CREATE TABLE IF NOT EXISTS plans (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  days INTEGER NOT NULL,
  price_vnd INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at REAL
)`,
  `INSERT OR IGNORE INTO plans (code, name, days, price_vnd, active, sort) VALUES ('m1', 'Buồng Lái 1 tháng', 30, 1200000, 1, 1), ('m3', 'Buồng Lái 3 tháng', 90, 2880000, 1, 2)`,
];

/**
 * Cột thêm sau khi bảng đã có dữ liệu (SQLite không có ADD COLUMN IF NOT EXISTS → server tự dò bằng PRAGMA table_info).
 * Bảng mới tạo đã có sẵn các cột này trong CREATE TABLE ở trên.
 */
export const COLUMN_MIGRATIONS: { table: string; column: string; ddl: string }[] = [
  { table: "users", column: "access_kind", ddl: "ALTER TABLE users ADD COLUMN access_kind TEXT NOT NULL DEFAULT ''" },
  { table: "users", column: "access_until", ddl: "ALTER TABLE users ADD COLUMN access_until REAL" },
  { table: "users", column: "renew_requested_at", ddl: "ALTER TABLE users ADD COLUMN renew_requested_at REAL" },
];

/** Index chạy sau khi đã chắc chắn có cột. */
export const POST_MIGRATION: string[] = [
  `CREATE INDEX IF NOT EXISTS users_access ON users(access_until)`,
];

export const schemaSql = () => [...SCHEMA, ...POST_MIGRATION].map((s) => s.trim() + ";").join("\n\n") + "\n";
