/**
 * Tạo (hoặc nâng quyền) tài khoản ADMIN đăng nhập bằng email + mật khẩu — dùng khi chưa có đăng nhập Google
 * (chưa có tên miền HTTPS). Mật khẩu tạm in ra 1 lần, lần đầu đăng nhập phải đổi.
 * Dùng cấu hình DB trong .env (D1_MODE=local / worker / rest).
 *
 *   npm run tao-admin -w server -- email@cua-anh.com "Họ tên"
 */
const email = String(process.argv[2] ?? "").trim().toLowerCase();
const name = String(process.argv[3] ?? "").trim();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Cách dùng: npm run tao-admin -w server -- email@cua-anh.com "Họ tên"');
  process.exit(1);
}

const { db, hashPassword, tempPassword } = await import("../src/db/store.js");
if (!db.configured) { console.error("Chưa cấu hình DB (D1_MODE trong .env)."); process.exit(1); }
await db.connect();
if (!db.ready) { console.error("Không kết nối được DB:", db.error); process.exit(1); }

const pw = tempPassword(12);
const hash = await hashPassword(pw);
const now = Date.now() / 1000;
const found = await db.findByEmail(email);
let username: string;
if (found) {
  await db.patchUser(found.username, { role: "admin", status: "active", lock_reason: "", password_hash: hash, must_change_password: 1, approved_by: "tao-admin", approved_at: now });
  await db.logoutAll(found.username);
  username = found.username;
  console.log(`Đã nâng ${email} (${username}) lên admin và đặt lại mật khẩu tạm.`);
} else {
  const u = await db.createUser({ email, full_name: name || email.split("@")[0], role: "admin", status: "active", source: "admin",
    password_hash: hash, must_change_password: 1, approved_by: "tao-admin", approved_at: now });
  username = u.username;
  console.log(`Đã tạo admin ${email} (${username}).`);
}
await db.log("tao-admin", "create_admin", username, email);
console.log(`
  Đăng nhập tại  /auth  (ô "đăng nhập bằng mật khẩu")
  Email:         ${email}
  Mật khẩu tạm:  ${pw}
  → Lần đầu đăng nhập hệ thống sẽ bắt đặt mật khẩu mới. Đóng cửa sổ này sau khi đã ghi lại.
`);
