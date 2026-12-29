/** Bảng lịch sử lệnh dưới phần phân tích: ngày, giờ, lệnh, Entry, SL, TP, kết quả. Bấm một dòng để vẽ lên chart. */
import { useState } from "react";
import type { Order, OrdersData } from "../../api/types";
import { Segmented } from "../../components/common/Segmented";
import { useStoredState } from "../../hooks/useStoredState";
import { useLang, useT, locale } from "../../i18n/lang";
import { periodStart, type Period } from "./orders";
import { Curve } from "../stats/StatsPage";

const PERIODS: { value: Period; label: string; en: string }[] = [
  { value: "day", label: "Hôm nay", en: "Today" }, { value: "3d", label: "3 ngày", en: "3 days" },
  { value: "week", label: "7 ngày", en: "7 days" }, { value: "all", label: "Tất cả", en: "All" },
];
const PAGE = 30;
const f2 = (x: number | null | undefined) => (x == null ? "—" : Number(x).toFixed(2));
const cell: React.CSSProperties = { padding: "7px 10px", whiteSpace: "nowrap", textAlign: "left", borderBottom: "1px solid rgba(128,140,160,.18)" };

/** Hiệu suất gọn + đường pip cộng dồn của mọi lệnh đang hiện (tín hiệu và MT5). */
function performance(list: Order[]) {
  const done = list.filter((o) => o.result === "win" || o.result === "loss").sort((a, b) => a.recv_ts - b.recv_ts);
  const pips = done.map((o) => o.close_pip ?? 0);
  const win = done.filter((o) => o.result === "win").length;
  const total = pips.reduce((s, x) => s + x, 0);
  const gain = pips.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const lost = -pips.filter((x) => x < 0).reduce((s, x) => s + x, 0);
  let cum = 0, peak = 0, dd = 0;
  for (const x of pips) { cum += x; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); }
  let sum = 0;
  return {
    curve: done.map((o, i) => ({ t: o.recv_ts, pips: (sum += pips[i]) })),
    n: done.length, win, loss: done.length - win, total, dd,
    winrate: done.length ? `${Math.round((win * 100) / done.length)}%` : "—",
    avg: done.length ? total / done.length : null,
    pf: lost > 0 ? (gain / lost).toFixed(2) : done.length ? "∞" : "—",
  };
}
const sign = (x: number) => (x > 0 ? "+" : "") + x.toFixed(0);

/** Gộp theo tháng (giờ VN), tháng mới nhất trước. Cùng cách tính với các ô hiệu suất. */
function monthly(list: Order[]) {
  const months = new Map<string, Order[]>();
  for (const o of list) {
    const key = new Date((o.recv_ts + 7 * 3600) * 1000).toISOString().slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), o]);
  }
  return [...months].sort(([a], [b]) => b.localeCompare(a))
    .map(([key, orders]) => ({ label: `${key.slice(5)}/${key.slice(0, 4)}`, ...performance(orders) }))
    .filter((m) => m.n);
}

export function OrderHistory({ data, selected, onSelect }: {
  data: OrdersData | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const t = useT();
  const [lang] = useLang();
  const [per, setPer] = useStoredState<Period>("lohistper", "all");
  const [shown, setShown] = useState(PAGE);

  const all = data?.orders ?? [];
  const from = periodStart(per);
  const list = all.filter((o) => !o.test && o.recv_ts >= from).sort((a, b) => b.recv_ts - a.recv_ts);
  const st = performance(list);
  const months = monthly(all.filter((o) => !o.test));       // luôn đủ mọi tháng, không theo nút Hôm nay / 7 ngày
  const kpis: [string, string, string][] = [
    ["Winrate", st.winrate, ""],
    [t("Thắng / Thua", "Wins / Losses"), `${st.win} / ${st.loss}`, ""],
    [t("Tổng pip", "Total pips"), sign(st.total), st.total >= 0 ? "up" : "dn"],
    [t("Pip / lệnh", "Pips / trade"), st.avg == null ? "—" : sign(st.avg), (st.avg ?? 0) >= 0 ? "up" : "dn"],
    ["Profit factor", st.pf, ""],
    [t("Sụt giảm lớn nhất", "Max drawdown"), st.dd ? `-${st.dd.toFixed(0)}` : "0", st.dd ? "dn" : ""],
  ];

  const when = (ts: number) => {
    const d = new Date(ts * 1000), z = { timeZone: "Asia/Ho_Chi_Minh" } as const;
    return {
      date: d.toLocaleDateString(locale(lang), { ...z, day: "2-digit", month: "2-digit", year: "numeric" }),
      time: d.toLocaleTimeString(locale(lang), { ...z, hour: "2-digit", minute: "2-digit", hour12: false }),
    };
  };
  const result = (o: Order) => {
    if (o.state === "pending") return { text: t("Chờ khớp", "Pending"), cls: "" };
    if (o.state === "open") return { text: t("Đang chạy", "Running"), cls: "" };
    if (o.state === "cancelled") return { text: t("Hủy", "Cancelled"), cls: "" };
    const pip = o.close_pip;
    const text = pip == null ? (o.result === "win" ? t("Thắng", "Win") : t("Thua", "Loss")) : `${pip > 0 ? "+" : ""}${pip.toFixed(0)} pip`;
    return { text, cls: o.result === "win" ? "up" : "dn" };
  };

  return (
    <section className="master" style={{ marginTop: 14, padding: 14 }}>
      <div className="mtop" style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <span className="eyebrow">{t("Lịch sử lệnh", "Order history")}</span>
        <Segmented options={PERIODS.map((p) => ({ value: p.value, label: lang === "en" ? p.en : p.label }))} value={per}
          onChange={(v: Period) => { setPer(v); setShown(PAGE); }} />
      </div>
      <div style={{ margin: "10px 0 4px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(105px, 1fr))", gap: 8 }}>
        {kpis.map(([label, v, c]) => (
          <div key={label} style={{ border: "1px solid rgba(128,140,160,.25)", borderRadius: 8, padding: "6px 10px" }}>
            <div style={{ fontSize: ".66rem", color: "var(--dim)" }}>{label}</div>
            <b className={c} style={{ fontSize: "1.05rem" }}>{v}</b>
          </div>
        ))}
      </div>
      <h3 className="st-h">{t("Pip cộng dồn", "Cumulative pips")}</h3>
      <div style={{ marginBottom: 12 }}><Curve data={st.curve} t={t} /></div>
      {months.length > 0 && (
        <>
          <h3 className="st-h">{t("Kết quả theo tháng", "Monthly results")}</h3>
          <div style={{ overflowX: "auto", marginBottom: 12 }}>
            <table style={{ borderCollapse: "collapse", fontSize: ".8rem" }}>
              <thead>
                <tr>
                  {[t("Tháng", "Month"), t("Lệnh đóng", "Closed"), t("Thắng / Thua", "Wins / Losses"), "Winrate", t("Tổng pip", "Total pips")].map((h) => (
                    <th key={h} style={{ ...cell, color: "var(--dim)", fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.label}>
                    <td style={cell}>{m.label}</td>
                    <td style={cell}>{m.n}</td>
                    <td style={cell}>{m.win} / {m.loss}</td>
                    <td style={cell}>{m.winrate}</td>
                    <td style={cell}><b className={m.total >= 0 ? "up" : "dn"}>{sign(m.total)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {list.length === 0 ? (
        <div className="lo-empty">{t("Chưa có lệnh trong khoảng thời gian này.", "No orders in this period.")}</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: ".8rem" }}>
            <thead>
              <tr>
                {[t("Ngày", "Date"), t("Giờ", "Time"), t("Lệnh", "Side"), t("Nguồn", "Source"), "Entry", "SL", "TP", t("Kết quả", "Result")].map((h) => (
                  <th key={h} style={{ ...cell, color: "var(--dim)", fontWeight: 600 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.slice(0, shown).map((o) => {
                const w = when(o.recv_ts), r = result(o);
                return (
                  <tr key={o.id} onClick={() => onSelect(selected === o.id ? null : o.id)}
                    style={{ cursor: "pointer", background: selected === o.id ? "rgba(128,140,160,.14)" : undefined }}>
                    <td style={cell}>{w.date}</td>
                    <td style={cell}>{w.time}</td>
                    <td style={cell}><b className={o.side === "BUY" ? "up" : "dn"}>{o.side}</b></td>
                    <td style={cell}>{o.indi}{o.tf ? ` · ${o.tf}` : ""}</td>
                    <td style={cell}>{(o.entries || []).map(f2).join(" / ")}</td>
                    <td style={cell}>{f2(o.sl)}</td>
                    <td style={cell}>
                      {(o.tps || []).map((tp, i) => (
                        <span key={i} style={{ marginRight: 8, fontWeight: o.tp_hit > i ? 700 : 400 }} className={o.tp_hit > i ? "up" : ""}>{f2(tp)}</span>
                      ))}
                    </td>
                    <td style={cell}><b className={r.cls}>{r.text}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {list.length > shown && (
        <button type="button" className="ai-btn sm" style={{ marginTop: 10 }} onClick={() => setShown(shown + PAGE)}>
          {t(`Xem thêm ${list.length - shown} lệnh cũ`, `Show ${list.length - shown} older orders`)}
        </button>
      )}
    </section>
  );
}
