/**
 * Tạo dữ liệu demo trên SQLite cục bộ (D1_MODE=local) để thử luồng tài khoản mà không cần Cloudflare / Google.
 * Chạy:  npm run demo:seed -w server      (chạy lại nhiều lần không sao — tài khoản đã có thì bỏ qua)
 */
process.env.D1_MODE ||= "local";
if (process.env.D1_MODE !== "local") { console.error("demo:seed chỉ chạy với D1_MODE=local (không đụng DB thật)."); process.exit(1); }

const { db, hashPassword } = await import("../src/db/store.js");
await db.connect();
if (!db.ready) { console.error("Không mở được DB cục bộ:", db.error); process.exit(1); }

const now = Date.now() / 1000;
const users = [
  { username: "admin", email: "admin@demo.local", full_name: "Admin KN (demo)", role: "admin" as const, status: "active" as const, password: "Admin#2026" },
  { username: "khachcho", email: "khachcho@demo.local", full_name: "Nguyễn Văn Chờ", role: "member" as const, status: "pending" as const, password: "Khach#2026", source: "google" },
  { username: "khachkhoa", email: "khachkhoa@demo.local", full_name: "Trần Thị Khóa", role: "member" as const, status: "locked" as const, password: "Khoa#2026", lock_reason: "Ngừng giao dịch quá 60 ngày" },
];
for (const u of users) {
  if (await db.findByEmail(u.email)) continue;
  await db.createUser({ username: u.username, email: u.email, full_name: u.full_name, role: u.role, status: u.status, source: u.source ?? "admin",
    lock_reason: u.lock_reason ?? "", password_hash: await hashPassword(u.password), approved_at: u.status === "active" ? now : null });
}
await db.patchUser("khachcho", { claim_broker: "Vantage", claim_account: "36001234", claim_note: "đăng ký sàn bằng mail khác", claim_at: now });
await db.importUsers([
  { email: "import1@demo.local", full_name: "Lê Nhập (chưa có mật khẩu)", broker: "Exness", account: "777" },
  { email: "import2@demo.local", full_name: "Phạm Nhập Hai", broker: "GTC", account: "888" },
], "demo");

console.log(`
Đã tạo dữ liệu demo. Đăng nhập tại http://localhost:${process.env.PORT ?? 8788}/auth bằng ô "mật khẩu":

  Admin           admin@demo.local       Admin#2026   → vào dashboard + tab ⚙ Quản trị
  Khách chờ duyệt khachcho@demo.local    Khach#2026   → màn hình chờ duyệt
  Khách bị khóa   khachkhoa@demo.local   Khoa#2026    → màn hình bị khóa
  Khách import    import1@demo.local     (chưa có)    → báo "chưa có mật khẩu"; admin cấp MK tạm ở tab Thành viên
`);
