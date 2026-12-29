/** 📦 Vùng Hỗ trợ / Kháng cự của khung đang xem — 3 vùng còn hiệu lực gần giá nhất mỗi bên. */
import type { Timeframe, Zone, ZoneSet } from "../../../api/types";
import { useT } from "../../../i18n/lang";

function nearest(zones: Zone[], price: number | null) {
  const mid = (z: Zone) => (z.bottom + z.top) / 2;
  const list = price ? zones.slice().sort((a, b) => Math.abs(mid(a) - price) - Math.abs(mid(b) - price)) : zones;
  return list.slice(0, 3);
}

function ZoneRows({ zones, price }: { zones: Zone[]; price: number | null }) {
  const t = useT();
  if (!zones.length) return <div className="znone">{t("Chưa có vùng rõ", "No clear zone")}</div>;
  return (
    <>
      {zones.map((z) => {
        const dd = price ? (((z.bottom + z.top) / 2 - price) / price) * 100 : 0;
        return (
          <div key={z.t + ":" + z.top} className="zrow">
            <span className="zpx">
              {z.bottom.toFixed(1)} – {z.top.toFixed(1)}
            </span>
            <span className="zd">{(dd >= 0 ? "+" : "") + dd.toFixed(2)}%</span>
          </div>
        );
      })}
    </>
  );
}

/** Nội dung tab Hỗ trợ / Kháng cự. */
export function SupplyDemand({ tf, set, price, trend }: { tf: Timeframe; set: ZoneSet | undefined; price: number | null; trend: number }) {
  const t = useT();
  const live = (set?.zones ?? []).filter((z) => !z.mitigated);
  const supply = nearest(live.filter((z) => z.bias === -1), price);
  const demand = nearest(live.filter((z) => z.bias === 1), price);
  return (
    <>
      <div className="tab-head">
        <span>{t("Vùng còn hiệu lực gần giá nhất", "Active zones nearest to price")} · {tf}</span>
        <span className="lo-live">{t("Xu hướng chính", "Main trend")}: {trend === 1 ? t("TĂNG", "UP") : trend === -1 ? t("GIẢM", "DOWN") : t("chưa rõ", "unclear")}</span>
      </div>
      <div className="zwrap">
        <div className="zcol">
          <div className="zlab sell">🔴 {t("Kháng cự — vùng canh SELL", "Resistance — SELL zones")}</div>
          <ZoneRows zones={supply} price={price} />
        </div>
        <div className="zcol">
          <div className="zlab buy">🟢 {t("Hỗ trợ — vùng canh BUY", "Support — BUY zones")}</div>
          <ZoneRows zones={demand} price={price} />
        </div>
      </div>
    </>
  );
}
