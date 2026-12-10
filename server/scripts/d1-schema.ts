/** Sinh cloudflare/d1-proxy/schema.sql từ src/db/schema.ts:  npm run d1:schema -w server */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { schemaSql } from "../src/db/schema.js";

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../cloudflare/d1-proxy/schema.sql");
fs.writeFileSync(out, "-- Sinh tự động từ server/src/db/schema.ts — đừng sửa tay.\n\n" + schemaSql(), "utf8");
console.log("Đã ghi", out);
