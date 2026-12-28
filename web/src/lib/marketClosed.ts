/** Vì sao giá vàng đang đứng: tính theo giờ New York (tự đúng cả giờ mùa hè). Trả null nếu đang trong giờ giao dịch. */
export function goldClosed(now = new Date()): [vi: string, en: string] | null {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hourCycle: "h23", weekday: "short", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const y = Number(p.year), m = Number(p.month), d = Number(p.day), h = Number(p.hour);
  const holiday = (vi: string, en: string): [string, string] => [`Vàng nghỉ lễ ${vi}`, `Gold market closed for ${en}`];
  if (m === 12 && d === 25) return holiday("Giáng sinh", "Christmas");
  if (m === 1 && d === 1) return holiday("Năm mới", "New Year");
  if (isGoodFriday(y, m, d)) return holiday("Thứ Sáu Tuần Thánh", "Good Friday");
  if (p.weekday === "Sat" || (p.weekday === "Fri" && h >= 17) || (p.weekday === "Sun" && h < 18))
    return ["Vàng nghỉ cuối tuần, mở lại sáng thứ Hai", "Gold market closed for the weekend"];
  if (h === 17) return ["Vàng nghỉ giữa phiên khoảng 1 giờ mỗi ngày", "Daily one-hour market break"];
  return null;
}

/** Thứ Sáu trước lễ Phục sinh (thuật toán tính Phục sinh Gregory). */
function isGoodFriday(y: number, m: number, d: number): boolean {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const good = new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1 - 2));
  return good.getUTCMonth() + 1 === m && good.getUTCDate() === d;
}
