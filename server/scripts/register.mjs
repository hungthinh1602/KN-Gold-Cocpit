// Cho phép chạy thử file .ts import nhau bằng đuôi .js: node --import ./server/scripts/register.mjs <script>
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
