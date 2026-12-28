/** Các lớp bật/tắt trên chart tab AI (nhớ trong localStorage "ailayers", cùng khoá bản cũ). */
import type { Timeframe } from "../../api/types";

export type Layers = Record<string, boolean | undefined>;

/** Nút lớp chính (hàng 2 của thanh điều khiển chart). Cảnh báo giá luôn hiện — quản lý ở nút 🔔 hàng 1. */
export const MAIN_LAYERS = [
  { key: "struct", label: "Cấu trúc", en: "Structure" },
  { key: "sd", label: "Hỗ trợ/Kháng cự", en: "Support/Resistance" },
  { key: "smcM", label: "SMC", en: "SMC" },
  { key: "ictM", label: "ICT", en: "ICT" },
  { key: "crtM", label: "CRT", en: "CRT" },
  { key: "pattern", label: "Mô hình giá", en: "Patterns" },
  { key: "sess", label: "Phiên", en: "Sessions" },
  { key: "order", label: "Lệnh Live", en: "Live orders" },
  { key: "draw", label: "Hình vẽ", en: "Drawings" },
] as const;
export type LayerKey = (typeof MAIN_LAYERS)[number]["key"];

/** Tuỳ chọn phụ của lớp Lệnh Live — MẶC ĐỊNH BẬT. */
export const ORDER_OPTS = [
  { key: "ordLevels", label: "Entry / SL / TP", en: "Entry / SL / TP" },
  { key: "ordHist", label: "Lịch sử lệnh", en: "Order history" },
] as const;

/** Tuỳ chọn phụ của lớp Phiên — MẶC ĐỊNH BẬT (chỉ tắt khi = false). */
export const SESS_OPTS = [
  { key: "sessBg", label: "Nền phiên Á/Âu/Mỹ", en: "Asia/London/NY shading" },
  { key: "sessAsia", label: "Đỉnh/đáy phiên Á", en: "Asia high/low" },
  { key: "sessPD", label: "Đỉnh/đáy hôm qua", en: "Previous day high/low" },
] as const;

/** Tuỳ chọn phụ của Cấu trúc sóng — MẶC ĐỊNH BẬT (chỉ tắt khi = false). */
export const WAVE_OPTS = [
  { key: "wvE", label: "Sóng chính", en: "Main swing" },
  { key: "wvI", label: "Nội bộ", en: "Internal" },
  { key: "wvBos", label: "BOS/CHoCH", en: "BOS/CHoCH" },
  { key: "wvIdm", label: "IDM/Sweep", en: "IDM/Sweep" },
  { key: "wvSW", label: "Strong/Weak", en: "Strong/Weak" },
  { key: "wvPD", label: "Premium/Discount", en: "Premium/Discount" },
] as const;

/** Cung/Cầu khung lớn hơn vẽ chồng lên khung đang xem. */
export const SD_HTF: { key: string; tf: Timeframe; label: string }[] = [
  { key: "sdH1", tf: "H1", label: "H1" },
  { key: "sdH4", tf: "H4", label: "H4" },
  { key: "sdD1", tf: "D1", label: "D" },
  { key: "sdW1", tf: "W1", label: "W" },
  { key: "sdMN", tf: "MN", label: "M" },
];

/** Mô hình trường phái: lớp → khoá dữ liệu school[tf][...] */
export const SCHOOL_LAYERS = [
  { layer: "smcM", key: "smc", icon: "💧" },
  { layer: "ictM", key: "ict", icon: "⏱️" },
  { layer: "crtM", key: "crt", icon: "🕯️" },
] as const;

export const waveOn = (L: Layers, k: string) => L[k] !== false;
