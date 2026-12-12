// Stage 3 of extraction quality (12.12.2026): cells moved to automatic by
// a manager, from the data. A cell (lib/proposal-quality.ts) that passes
// the bar at a high review level, and whose kind "ביטול" can take back, is
// moved on "איכות החילוץ" with "להעביר לאוטומטי"; its proposals then enter
// a file on their own (lib/knowledge-proposals.ts, tierOf, code
// promotedCell), after every check on the item itself. "להחזיר לאישור
// ידני" sends it back. The list lives in one AppSetting
// (AUTO_CELLS_KEY), with its history: a cell sent back keeps its entry,
// with `demotedAt`, and moving it again adds a new one.
//
// Each promoted cell has its own first days: every item of it that
// entered on its own is looked at for AUTO_REVIEW_ALL_DAYS from
// `promotedAt`, then the usual sample (lib/auto-apply.ts).
//
// Pure: no database.

import { AUTO_REVIEW_ALL_DAYS } from "@/lib/auto-apply";
import { revertibleKind, type ConfidenceLike, type ProposalTargetLike } from "@/lib/knowledge-proposals";

export const AUTO_CELLS_KEY = "knowledge.auto_cells";

const DAY = 86_400_000;

export type PromotedCell = {
  /// lib/proposal-quality.ts, cellKey: "<kind>|<CREATE or CHANGE>|HIGH".
  key: string;
  promotedAt: Date;
  /// Who moved it; null for the migration's seed.
  promotedById: string | null;
  /// A line on who decided, when it was not a person on the screen.
  note: string | null;
  demotedAt: Date | null;
  demotedById: string | null;
};

function readDate(v: unknown): Date | null {
  const d = typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

/// The setting's value read back: `{ cells: [...] }`. Anything malformed
/// is left out.
export function readAutoCells(value: unknown): PromotedCell[] {
  const v = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const cells = Array.isArray(v.cells) ? v.cells : [];
  return cells.flatMap((c) => {
    if (!c || typeof c !== "object") return [];
    const r = c as Record<string, unknown>;
    const key = str(r.key);
    const promotedAt = readDate(r.promotedAt);
    if (!key || !promotedAt || !splitCellKey(key)) return [];
    return [{ key, promotedAt, promotedById: str(r.promotedById), note: str(r.note), demotedAt: readDate(r.demotedAt), demotedById: str(r.demotedById) }];
  });
}

export function writeAutoCells(cells: PromotedCell[]): { cells: Record<string, string | null>[] } {
  return {
    cells: cells.map((c) => ({
      key: c.key,
      promotedAt: c.promotedAt.toISOString(),
      promotedById: c.promotedById,
      note: c.note,
      demotedAt: c.demotedAt?.toISOString() ?? null,
      demotedById: c.demotedById,
    })),
  };
}

/// The cells in force: moved and not sent back.
export function activeCells(cells: PromotedCell[]): PromotedCell[] {
  return cells.filter((c) => !c.demotedAt);
}

export function activeCellKeys(cells: PromotedCell[]): Set<string> {
  return new Set(activeCells(cells).map((c) => c.key));
}

/// A cell key read back, or null when it is not one.
export function splitCellKey(key: string): { kind: string; action: "CREATE" | "CHANGE"; level: ConfidenceLike } | null {
  const [kind, action, level] = key.split("|");
  if (!kind || (action !== "CREATE" && action !== "CHANGE") || (level !== "HIGH" && level !== "MEDIUM" && level !== "LOW")) return null;
  return { kind, action, level };
}

/// When a promoted cell's first days end: until then every item of it
/// that entered on its own is looked at.
export function reviewWindowEnd(promotedAt: Date): Date {
  return new Date(promotedAt.getTime() + AUTO_REVIEW_ALL_DAYS * DAY);
}

/// Whether "ביטול" can take back an approved proposal of this cell's kind
/// and action (a change is read as an update: a contradiction never
/// enters on its own).
export function cellRevertible(kind: string, action: "CREATE" | "CHANGE"): boolean {
  const target = (kind.startsWith("FACT.") ? "FACT" : kind) as ProposalTargetLike;
  if (target === "TASK" || target === "DOMAIN") return false;
  return revertibleKind(target, action === "CREATE" ? "CREATE" : "SUPERSEDE");
}

/// Why a cell cannot be moved to automatic, or null when it can:
/// `promoted` it already is; `auto` it enters on its own by the static
/// rule; `notHigh` only a high review level is; `noRevert` "ביטול" cannot
/// take its kind back; `belowBar` it does not pass the bar (status not
/// "passes").
export type PromotionBlocker = "promoted" | "auto" | "notHigh" | "noRevert" | "belowBar";

export function promotionBlocker(
  cell: { key: string; kind: string; action: "CREATE" | "CHANGE"; level: ConfidenceLike; status: string; tier: string },
  promoted: ReadonlySet<string>
): PromotionBlocker | null {
  if (promoted.has(cell.key)) return "promoted";
  if (cell.tier === "AUTO") return "auto";
  if (cell.level !== "HIGH") return "notHigh";
  if (!cellRevertible(cell.kind, cell.action)) return "noRevert";
  if (cell.status !== "passes") return "belowBar";
  return null;
}

/// The promoted cell an auto-applied proposal of `cell`, decided at `at`,
/// entered under: the latest entry of that key moved before `at` and not
/// sent back by then. Null when none.
export function promotionAt(cells: PromotedCell[], cell: string, at: Date): PromotedCell | null {
  const t = at.getTime();
  return (
    cells
      .filter((c) => c.key === cell && c.promotedAt.getTime() <= t && (!c.demotedAt || c.demotedAt.getTime() > t))
      .sort((a, b) => b.promotedAt.getTime() - a.promotedAt.getTime())[0] ?? null
  );
}
