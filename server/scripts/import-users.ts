/**
 * Nhập hàng loạt tài khoản đã xác minh từ file CSV (cùng định dạng với trang Quản trị → Nhập danh sách).
 * Dùng cấu hình D1 trong .env.  Chạy:  npm run import-users -w server -- duong-dan/file.csv
 */
import fs from "node:fs";
import { parseImport } from "../../web/src/features/admin/csv.js";

const file = process.argv[2];
if (!file || !fs.existsSync(file)) { console.error("Cách dùng: npm run import-users -w server -- duong-dan/file.csv"); process.exit(1); }

const { db } = await import("../src/db/store.js");
if (!db.configured) { console.error("Chưa cấu hình D1 (D1_MODE trong .env)"); process.exit(1); }

const { rows, columns, ignored } = parseImport(fs.readFileSync(file, "utf8"));
console.log(`Đọc được ${rows.length} dòng hợp lệ (bỏ ${ignored}) · cột: ${columns.join(", ")}`);
let added = 0, updated = 0, skipped = 0;
for (let i = 0; i < rows.length; i += 1000) {
  const r = await db.importUsers(rows.slice(i, i + 1000), "script");
  added += r.added; updated += r.updated; skipped += r.skipped;
  for (const e of r.errors) console.warn("  " + e);
  console.log(`  … ${Math.min(i + 1000, rows.length)}/${rows.length}`);
}
await db.log("script", "import", file, `thêm ${added}, cập nhật ${updated}, bỏ qua ${skipped}`);
console.log(`Xong: thêm ${added}, cập nhật ${updated}, bỏ qua ${skipped}`);
