/**
 * Cấu hình server — biến môi trường + các file khóa trong thư mục dữ liệu.
 *
 * Thư mục dữ liệu (DATA_DIR, mặc định server/data) chứa:
 *   web_password.txt     mật khẩu vào web (có file này → mở ra Internet + bắt đăng nhập)
 *   tv_webhook_token.txt token webhook TradingView
 *   ai_push_key.txt      khóa đẩy bài phân tích từ chat (header X-AI-Key)
 *   orders.json          lịch sử Lệnh Live
 *   ai_note.json         bài phân tích Claude viết
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(here, "../data"));
fs.mkdirSync(dataDir, { recursive: true });

/** Đọc dòng đầu của 1 file trong thư mục dữ liệu ("" nếu không có). Đọc mỗi lần gọi → đổi file không cần khởi động lại. */
export function readSecret(file: string): string {
  try {
    return fs.readFileSync(path.join(dataDir, file), "utf8").split(/\r?\n/)[0].trim();
  } catch {
    return "";
  }
}

export const config = {
  /** Cổng web (bản Python cũ đang dùng 8787 → bản mới dev chạy 8788 để chạy song song). */
  port: Number(env("PORT") || 8788),
  /** Địa chỉ lắng nghe. Trống = tự chọn (có GOLD_WEB_PASS → 0.0.0.0, không có → chỉ máy này). HOST=0.0.0.0 → mở cho máy khác trong mạng LAN. */
  host: () => env("HOST"),
  /** Địa chỉ cầu nối MT5 (mt5-bridge/bridge.py). */
  bridgeUrl: process.env.BRIDGE_URL ?? "http://127.0.0.1:8790",
  /** Cầu nối thứ hai chỉ để lấy giá + nến (vd MT5 OANDA). Trống = dùng chung cầu nối chính. */
  priceBridgeUrl: () => env("PRICE_BRIDGE_URL"),
  /** Thời gian chờ tối đa mỗi lần gọi bridge (ms). */
  bridgeTimeoutMs: Number(process.env.BRIDGE_TIMEOUT_MS ?? 40_000),
  /** Mở thêm cổng 80 chỉ để nhận webhook TradingView (TradingView chỉ bắn 80/443). 0 = không mở. */
  webhookPort: Number(process.env.WEBHOOK_PORT ?? 80),
  dataDir,
  webPassword: () => process.env.GOLD_WEB_PASS?.trim() || readEnv("GOLD_WEB_PASS") || readSecret("web_password.txt"),
  tvToken: () => process.env.TV_WEBHOOK_TOKEN?.trim() || readEnv("TV_WEBHOOK_TOKEN") || readSecret("tv_webhook_token.txt"),
  aiPushKey: () => process.env.AI_PUSH_KEY?.trim() || readEnv("AI_PUSH_KEY") || readSecret("ai_push_key.txt"),
  /** Bot Telegram (notify/telegram.ts). Không có token/chat → không gửi. */
  telegramToken: () => offline() ? "" : process.env.TELEGRAM_BOT_TOKEN?.trim() || readEnv("TELEGRAM_BOT_TOKEN") || readSecret("telegram_bot_token.txt"),
  telegramChatId: () => process.env.TELEGRAM_CHAT_ID?.trim() || readEnv("TELEGRAM_CHAT_ID"),
  telegramAlertChatId: () => process.env.TELEGRAM_ALERT_CHAT_ID?.trim() || readEnv("TELEGRAM_ALERT_CHAT_ID"),
  telegramSendTest: () => (process.env.TELEGRAM_SEND_TEST?.trim() || readEnv("TELEGRAM_SEND_TEST")) === "1",
  /** Nhóm/người nhận thông báo quản trị (khách mới chờ duyệt, khách bị khóa). Mặc định = TELEGRAM_CHAT_ID. */
  telegramAdminChatId: () => env("TELEGRAM_ADMIN_CHAT_ID"),

  /** Cloudflare D1 (db/d1.ts). */
  d1: {
    mode: () => env("D1_MODE").toLowerCase(),
    workerUrl: () => env("D1_WORKER_URL"),
    workerSecret: () => env("D1_WORKER_SECRET"),
    accountId: () => env("CF_ACCOUNT_ID"),
    databaseId: () => env("CF_D1_DATABASE_ID"),
    apiToken: () => env("CF_API_TOKEN"),
    localFile: () => env("D1_LOCAL_FILE"),
  },

  /** Đăng nhập Google: OAuth Client ID (loại "Web application") trên Google Cloud Console. */
  googleClientId: () => (offline() ? "" : env("GOOGLE_CLIENT_ID")),
  /** Email luôn là admin khi đăng nhập Google (cách nhau dấu phẩy). */
  adminEmails: () => env("ADMIN_EMAILS").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean),
  /** Cho phép đăng ký bằng tên đăng nhập + mật khẩu (mặc định tắt — chỉ đăng ký bằng Gmail). */
  allowPasswordRegister: () => offline() || env("ALLOW_PASSWORD_REGISTER") === "1",
  /** Địa chỉ công khai của web (để gắn link trong tin Telegram), vd https://app.kncoffeetrading.com */
  publicUrl: () => (offline() ? "" : env("PUBLIC_URL").replace(/\/+$/, "")),
  /** Link Telegram để khách liên hệ admin, vd https://t.me/kncoffee_admin */
  adminTelegramUrl: () => env("ADMIN_TELEGRAM_URL"),
  /** Link mở tài khoản sàn dưới hệ thống KN (nút "Tôi chưa có tài khoản"). */
  ibRegisterUrl: () => env("IB_REGISTER_URL"),

  /** Hạn dùng (access/service.ts). */
  access: {
    /** Số ngày mỗi lần cấp / gia hạn. */
    days: () => Math.max(1, Number(env("ACCESS_DAYS") || 30)),
    /** Còn ≤ số ngày này → nhắc sắp hết hạn. */
    warnDays: () => Math.max(1, Number(env("EXPIRY_WARN_DAYS") || 7)),
    /** Số thiết bị đăng nhập cùng lúc cho mỗi khách (admin không giới hạn). 0 = không giới hạn. */
    maxDevices: () => Math.max(0, Number(env("MAX_DEVICES") || 2)),
    /** Giờ VN gửi tin tổng hợp hạn dùng cho admin (-1 = tắt). */
    digestHour: () => Number(env("DAILY_DIGEST_HOUR") || 8),
  },

  /** Thông tin nhận tiền hiển thị khi khách mua gói. */
  pay: {
    /** PAYMENTS_ENABLED=1 → bật mua gói / thanh toán. Mặc định tắt (đang miễn phí, khách ngoài liên hệ admin để được duyệt). */
    enabled: () => env("PAYMENTS_ENABLED") === "1",
    /** Mã ngân hàng theo VietQR (vd VCB, MB, TCB, ACB, BIDV…). */
    bankId: () => env("PAY_BANK_ID"),
    bankAccount: () => env("PAY_BANK_ACCOUNT"),
    bankOwner: () => env("PAY_BANK_OWNER"),
    usdtTrc20: () => env("PAY_USDT_TRC20"),
    usdtBep20: () => env("PAY_USDT_BEP20"),
  },

  /** Xác minh khách thuộc hệ thống KN (ib/verifier.ts). */
  ib: {
    /** manual = admin tra tay trên KN Portal rồi duyệt; api = server tự gọi API KN Portal. */
    mode: () => (env("IB_CHECK_MODE").toLowerCase() === "api" ? "api" : "manual") as "manual" | "api",
    apiUrl: () => env("IB_CHECK_API_URL"),
    apiKey: () => env("IB_CHECK_API_KEY"),
    /** Link tra cứu cho admin, {email} được thay bằng email khách. */
    checkUrlTemplate: () => env("IB_CHECK_URL_TEMPLATE") || "https://kncoffeetrading.com/check?tim={email}#kq",
    /** Ngừng giao dịch quá số ngày này → khóa (chỉ khi IB_CHECK_MODE=api). */
    inactiveDays: () => Number(env("IB_INACTIVE_DAYS") || 60),
    /** Kiểm tra lại mỗi khách sau số ngày này (chỉ khi IB_CHECK_MODE=api). */
    recheckDays: () => Number(env("IB_RECHECK_DAYS") || 7),
  },
};

/**
 * OFFLINE=1 (deploy\CHAY-THU-OFFLINE.bat): chạy thử trên máy với dữ liệu giả — không gửi Telegram, không dùng nút Google,
 * không dùng PUBLIC_URL, kể cả khi file .env có sẵn các giá trị thật.
 */
function offline(): boolean { return process.env.OFFLINE === "1"; }

function env(key: string): string {
  return process.env[key]?.trim() || readEnv(key);
}

function readEnv(key: string): string {
  const files = new Set([
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../.env"),
    path.resolve(process.cwd(), "server/.env"),
    path.resolve(here, "../.env"),
    path.resolve(here, "../../.env"),
    path.resolve(here, "../../../.env"),
  ]);
  for (const file of files) {
    try {
      for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (match?.[1] === key) return match[2].replace(/^['"]|['"]$/g, "").trim();
      }
    } catch { /* optional local env file */ }
  }
  return "";
}
