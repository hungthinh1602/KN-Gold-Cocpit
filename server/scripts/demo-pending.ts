/**
 * Thêm khách chờ duyệt giả (mật khẩu chung Cho#2026) vào DB demo (D1_MODE=local) để thử trang Quản trị → Chờ duyệt.
 * Chạy (server đang chạy cũng được):  npm run demo:cho -w server            → thêm 5 khách
 *                                      npm run demo:cho -w server -- 20      → thêm 20 khách
 */
process.env.D1_MODE ||= "local";
if (process.env.D1_MODE !== "local") { console.error("demo:cho chỉ chạy với D1_MODE=local (không đụng DB thật)."); process.exit(1); }

const count = Math.min(200, Math.max(1, Number(process.argv[2]) || 5));
const { db, hashPassword } = await import("../src/db/store.js");
const PASSWORD = "Cho#2026";
await db.connect();
if (!db.ready) { console.error("Không mở được DB cục bộ:", db.error); process.exit(1); }

const ho = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Huỳnh", "Phan", "Vũ", "Võ", "Đặng", "Bùi", "Đỗ"];
const dem = ["Văn", "Thị", "Minh", "Quốc", "Thanh", "Ngọc", "Hữu", "Thu", "Đức", "Hải"];
const ten = ["An", "Bình", "Cường", "Dũng", "Hà", "Hùng", "Lan", "Long", "Mai", "Nam", "Phúc", "Quân", "Tâm", "Thảo", "Trang", "Tuấn", "Vy", "Yến"];
const brokers = ["GTC", "Exness", "Vantage", "VT Markets", "HFM", "", ""];
const notes = ["", "", "đăng ký sàn bằng mail khác", "TK mới mở hôm qua", "bạn của anh Vượng giới thiệu", "Telegram @khach_vang"];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const strip = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();

const now = Date.now() / 1000;
const pwHash = await hashPassword(PASSWORD);
const added: string[] = [];
for (let i = 0; i < count; i++) {
  const name = `${pick(ho)} ${pick(dem)} ${pick(ten)}`;
  const email = `${strip(name.split(" ").slice(-1)[0])}${strip(name.split(" ")[0])}${Math.floor(Math.random() * 9000 + 1000)}@gmail.com`;
  if (await db.findByEmail(email)) { i--; continue; }
  const broker = pick(brokers);
  const needsAcc = broker === "VT Markets" || broker === "HFM";
  const account = broker && (needsAcc || Math.random() < 0.7) ? String(Math.floor(Math.random() * 90_000_000 + 10_000_000)) : "";
  const u = await db.createUser({ email, full_name: name, status: "pending", source: Math.random() < 0.85 ? "google" : "register", password_hash: pwHash });
  const at = now - Math.floor(Math.random() * 3 * 86400);
  if (broker || account) await db.patchUser(u.username, { claim_broker: broker, claim_account: account, claim_note: pick(notes), claim_at: at });
  added.push(`  ${name.padEnd(22)} ${email.padEnd(32)} ${broker ? `${broker} · ${account || "?"}` : "(chưa khai sàn)"}`);
}
console.log(`Đã thêm ${added.length} khách chờ duyệt (mật khẩu chung: ${PASSWORD}):\n${added.join("\n")}\n
Đăng nhập bằng 1 email ở trên + mật khẩu ${PASSWORD} tại /auth → thấy màn hình chờ duyệt.
Admin: tab ⚙ Quản trị → Chờ duyệt (bấm Làm mới, hoặc đợi 30 giây).`);
