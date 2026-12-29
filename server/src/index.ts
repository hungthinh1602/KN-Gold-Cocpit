import { eaRouter } from "./lab/ea-router.js";
/**
 * Buồng Lái Vàng — server Node.js.
 * Phục vụ API (/api/*), webhook TradingView và giao diện React đã build (web/dist).
 */
import express from "express";
import compression from "compression";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { accountPage, loginHandler, requireAuth, sharedLoginPage } from "./auth/auth.js";
import { accountRouter } from "./routes/accounts.js";
import { db } from "./db/store.js";
import { apiRouter } from "./routes/api.js";
import { marketRouter } from "./routes/market.js";
import { toolsRouter } from "./routes/tools.js";
import { publicRouter } from "./routes/public.js";
import { labRouter } from "./lab/router.js";
import { labGuard } from "./lab/guard.js";
import { labVisits } from "./lab/visits.js";
import { startAlertWatch } from "./tools/service.js";
import { webhookRouter } from "./routes/webhook.js";
import { startMacro } from "./macro/service.js";
import { startOrders, webhookStatus } from "./orders/service.js";
import { startAiScan } from "./ai/service.js";
import { startIbRecheck } from "./ib/flow.js";
import { startAccessDigest } from "./access/service.js";

const app = express();
app.set("trust proxy", "loopback");                            // sau Caddy / Cloudflare Tunnel chạy cùng máy → lấy đúng IP khách
app.use(compression());                                        // nén gzip — dữ liệu nến nặng
app.disable("x-powered-by");
// Header bảo mật cơ bản. HSTS chỉ bật khi web chạy HTTPS (PUBLIC_URL https://…).
// COOP same-origin-allow-popups: để cửa sổ "Đăng nhập bằng Google" gửi kết quả về được.
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (config.publicUrl().startsWith("https://")) res.setHeader("Strict-Transport-Security", "max-age=15552000");
  next();
});

app.use(webhookRouter);                                        // /webhook (khóa bằng token, trước lớp đăng nhập)

// File công khai của app (icon, manifest PWA, service worker, JS/CSS đã build) — không chứa dữ liệu, cho tải trước khi đăng nhập
const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");
const PUBLIC_FILE = /^\/(manifest\.webmanifest|sw\.js|icons\/[\w.-]+\.png|assets\/[\w.-]+\.(js|css|png|svg|woff2?))$/;
const serveDist = express.static(webDist);
app.use((req, res, next) => (PUBLIC_FILE.test(req.path) ? serveDist(req, res, next) : next()));

app.use(labVisits);                                            // đếm lượt truy cập
app.use(publicRouter(webDist));                                // trang giới thiệu + số liệu công khai

app.use(express.json({ limit: "200kb" }));
app.get("/auth", accountPage);
app.use("/api", eaRouter);                                  // EA trong MT5 (chỉ từ 127.0.0.1, không qua đăng nhập)
app.use(labGuard);                                             // giấu tài khoản riêng của chủ web
app.use(accountRouter);                                        // các route tài khoản tự kiểm tra session/role
app.get("/dang-nhap", sharedLoginPage);                        // mật khẩu chung — cửa dự phòng cho admin
app.post("/login", express.urlencoded({ extended: false }), loginHandler);
app.use(requireAuth);                                          // mọi thứ sau đây cần đăng nhập
app.use("/api", marketRouter);
app.use("/api", apiRouter);
app.use("/api", toolsRouter);
app.use("/api", labRouter);                                   // mục Chỉ báo: admin + mật khẩu riêng

// Giao diện React (bản build). Khi dev, Vite chạy riêng ở cổng 5173 và proxy /api về đây.
app.use(serveDist);
app.get("*", (_req, res) => res.sendFile(path.join(webDist, "index.html")));

startMacro();
startOrders();
startAiScan();
startAlertWatch();
startIbRecheck();                                              // chỉ chạy khi IB_CHECK_MODE=api
startAccessDigest();                                           // tin tổng hợp hạn dùng cho admin mỗi sáng
void db.connect();                                            // kết nối Cloudflare D1 nếu đã cấu hình (tạo bảng nếu chưa có)

// Có mật khẩu (VPS) → mở cho mọi IP; không có (máy dev) → chỉ máy này.
// HOST=0.0.0.0 trong .env → mở cho điện thoại / máy khác cùng mạng LAN.
const isPublic = Boolean(config.webPassword());
const host = config.host() || (isPublic ? "0.0.0.0" : "127.0.0.1");
const lanIps = () => Object.values(os.networkInterfaces()).flat()
  .filter((i): i is os.NetworkInterfaceInfo => Boolean(i && i.family === "IPv4" && !i.internal)).map((i) => i.address);
app.listen(config.port, host, () => {
  console.log(`Buong Lai Vang (Node) chay tai http://localhost:${config.port}${isPublic ? " (mo Internet, co khoa)" : ""}`);
  if (host !== "127.0.0.1" && host !== "localhost") {
    for (const ip of host === "0.0.0.0" ? lanIps() : [host]) console.log(`  May khac trong mang LAN mo: http://${ip}:${config.port}`);
    if (!isPublic && !db.configured) console.warn("  CANH BAO: chua co DB (D1_MODE) va GOLD_WEB_PASS -> ai trong mang cung vao duoc khong can dang nhap");
  }
});

// Cổng 80 chỉ để nhận webhook TradingView (TradingView chỉ bắn 80/443).
// WEBHOOK_PORT=0 → không mở (VPS lúc chạy song song: bản Python cũ còn giữ cổng 80).
if (isPublic && config.tvToken() && config.webhookPort > 0) {
  const hook = express();
  hook.use(webhookRouter);
  hook.get("/", (_req, res) => res.json({ ok: true, service: "Buong Lai Vang webhook" }));
  hook.listen(config.webhookPort, "0.0.0.0")
    .on("listening", () => { webhookStatus.port80 = "ok"; })
    .on("error", (e) => { webhookStatus.port80 = `lỗi mở cổng ${config.webhookPort}: ${e.message}`; });
}
