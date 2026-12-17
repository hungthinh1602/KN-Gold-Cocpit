/** Đọc CSV / dán từ Excel (tab) cho trang Nhập danh sách. */

export interface ImportRow {
  email: string; full_name?: string; phone?: string; broker?: string; account?: string; staff?: string;
  vip_tier?: string; vip_expiry?: number | null; note?: string;
}

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]/g, "");

const HEADERS: Record<string, keyof ImportRow> = {
  email: "email", gmail: "email", mail: "email", emailgmail: "email",
  hoten: "full_name", ten: "full_name", name: "full_name", fullname: "full_name", tenkhach: "full_name", khachhang: "full_name",
  sdt: "phone", phone: "phone", sodienthoai: "phone", dienthoai: "phone",
  san: "broker", broker: "broker",
  sotk: "account", taikhoan: "account", account: "account", login: "account", sotaikhoan: "account", mt5: "account", uid: "account",
  nhanvien: "staff", staff: "staff", nguoicham: "staff", sale: "staff",
  vip: "vip_tier", goi: "vip_tier", viptier: "vip_tier",
  hethan: "vip_expiry", vipexpiry: "vip_expiry", ngayhethan: "vip_expiry",
  ghichu: "note", note: "note",
};

/** Ngày → giây Unix (nhận 31/12/2026, 2026-12-31). */
function toEpoch(v: string): number | null {
  let m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], 23, 59) / 1000;
  m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59) / 1000;
  return null;
}

export function parseImport(text: string): { rows: ImportRow[]; columns: string[]; ignored: number } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { rows: [], columns: [], ignored: 0 };
  const first = lines[0];
  const sep = first.includes("\t") ? "\t" : (first.split(";").length > first.split(",").length ? ";" : ",");
  const head = splitLine(first, sep).map((h) => HEADERS[fold(h)]);
  const hasHeader = head.some(Boolean) && !first.includes("@");
  const cols: (keyof ImportRow | undefined)[] = hasHeader ? head : splitLine(first, sep).map((_, i) => (i === 0 ? "email" : undefined));
  if (!hasHeader) {
    // Không có tiêu đề: cột nào có @ là email
    const idx = splitLine(first, sep).findIndex((c) => c.includes("@"));
    cols.fill(undefined); cols[idx >= 0 ? idx : 0] = "email";
  }
  const rows: ImportRow[] = [];
  let ignored = 0;
  for (const line of hasHeader ? lines.slice(1) : lines) {
    const cells = splitLine(line, sep);
    const r: Record<string, unknown> = {};
    cols.forEach((k, i) => { if (k && cells[i]) r[k] = k === "vip_expiry" ? toEpoch(cells[i]) : cells[i]; });
    if (typeof r.email === "string" && r.email.includes("@")) rows.push(r as unknown as ImportRow); else ignored++;
  }
  return { rows, columns: cols.filter((c): c is keyof ImportRow => Boolean(c)), ignored };
}
