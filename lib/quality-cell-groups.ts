import { wilsonLower, type CellStatus, type QualityCell } from "@/lib/proposal-quality";
import { CELL_STATUS_RANK } from "@/lib/quality-cell-view";

// "איכות החילוץ", the cells table by kind (12.12.2026, Ariel): one row per
// kind with its totals across actions and levels, and the cells under it.
// Computed on the server from the report's cells (no extra read); the
// screen's filters and sorting are in lib/quality-cell-view.ts.

export type KindGroup = {
  kind: string;
  decided: number;
  good: number;
  share: number | null;
  lowerBound: number | null;
  volume: number;
  pending: number;
  inBulk: number;
  autoApplied: number;
  autoErrors: number;
  autoErrorRate: number | null;
  /// The best status among its cells (CELL_STATUS_RANK), and how many of
  /// its cells have it.
  best: CellStatus;
  bestCount: number;
  cellKeys: string[];
};

/// The kinds of `cells`, each with the totals of all its cells (small and
/// empty ones too: the screen may hide them, the totals count them).
export function groupCellsByKind(cells: Pick<QualityCell, "key" | "kind" | "decided" | "good" | "volume" | "pending" | "inBulk" | "autoApplied" | "autoErrors" | "status">[]): KindGroup[] {
  const groups = new Map<string, KindGroup>();
  for (const c of cells) {
    let g = groups.get(c.kind);
    if (!g) {
      g = { kind: c.kind, decided: 0, good: 0, share: null, lowerBound: null, volume: 0, pending: 0, inBulk: 0, autoApplied: 0, autoErrors: 0, autoErrorRate: null, best: c.status, bestCount: 0, cellKeys: [] };
      groups.set(c.kind, g);
    }
    g.decided += c.decided;
    g.good += c.good;
    g.volume += c.volume;
    g.pending += c.pending;
    g.inBulk += c.inBulk;
    g.autoApplied += c.autoApplied;
    g.autoErrors += c.autoErrors;
    g.cellKeys.push(c.key);
    if (CELL_STATUS_RANK[c.status] < CELL_STATUS_RANK[g.best]) {
      g.best = c.status;
      g.bestCount = 1;
    } else if (c.status === g.best) g.bestCount++;
  }
  for (const g of groups.values()) {
    g.share = g.decided ? g.good / g.decided : null;
    g.lowerBound = g.decided ? wilsonLower(g.good, g.decided) : null;
    g.autoErrorRate = g.autoApplied ? g.autoErrors / g.autoApplied : null;
  }
  return [...groups.values()];
}
