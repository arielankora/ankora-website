import { OTHER_KEY } from "@/lib/overview-trend-key";
import type { ChartDimension, TrendCell, TrendSeries } from "@/lib/app-domain/overview-trend";

/// The hours chart narrowed to one item of the other dimension: colored by
/// employee and showing only one client, or colored by client and showing
/// only one employee (28.12.2026, Ariel). Built in the browser from the
/// employee x client cells the server sends, so picking from the list needs
/// no round trip. Keeps the unfiltered series' legend, so everyone keeps
/// their color, and folds anyone outside it into "אחר" the way buildSeries
/// does.
export function filterSeries(
  series: TrendSeries,
  cells: TrendCell[][],
  dimension: ChartDimension,
  filterIndex: number,
  people: { key: string }[],
  clients: { key: string }[]
): TrendSeries {
  const inLegend = new Set(series.legend.map((l) => l.key));
  return {
    legend: series.legend,
    buckets: series.buckets.map((bucket, i) => {
      const totals = new Map<string, number>();
      for (const [p, c, hours] of cells[i] ?? []) {
        if ((dimension === "employee" ? c : p) !== filterIndex) continue;
        const rawKey = dimension === "employee" ? people[p]?.key : clients[c]?.key;
        const key = rawKey !== undefined && inLegend.has(rawKey) ? rawKey : OTHER_KEY;
        totals.set(key, (totals.get(key) ?? 0) + hours);
      }
      return {
        ...bucket,
        segments: series.legend.map(({ key, name }) => ({ key, name, hours: totals.get(key) ?? 0 })),
      };
    }),
  };
}
