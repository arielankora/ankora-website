// "איכות החילוץ", what the cells table shows (12.12.2026, Ariel): the
// filters, the sorting and which cells are hidden, kept in the address
// (search params) so a link keeps them. Pure and with no runtime import,
// so the browser runs it on the data the page already sent: no read per
// click. The kind totals are in lib/quality-cell-groups.ts.

export type ViewStatus = "auto" | "passes" | "near" | "below" | "notEnough";
export const VIEW_STATUSES: readonly ViewStatus[] = ["passes", "near", "auto", "below", "notEnough"] as const;

/// The default order: passing but not automatic yet, near, automatic,
/// below, not enough data. Also which status is a kind's "best".
export const CELL_STATUS_RANK: Record<ViewStatus, number> = { passes: 0, near: 1, auto: 2, below: 3, notEnough: 4 };

/// Under this many decisions a cell is hidden unless asked for.
export const SMALL_CELL_DECISIONS = 5;

export const SORT_KEYS = ["decided", "share", "lowerBound", "volume", "autoErrorRate"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type ViewLevel = "HIGH" | "MEDIUM" | "LOW";
export type ViewAction = "CREATE" | "CHANGE";

export type CellView = {
  status: ViewStatus[];
  level: ViewLevel | null;
  action: ViewAction | null;
  q: string;
  /// null: the default order (status, then volume).
  sort: SortKey | null;
  dir: "asc" | "desc";
  /// Show the cells with fewer than SMALL_CELL_DECISIONS decisions too.
  small: boolean;
};

export const DEFAULT_CELL_VIEW: CellView = { status: [], level: null, action: null, q: "", sort: null, dir: "desc", small: false };

/// The address names. Short and stable: links are shared.
export const VIEW_PARAMS = { status: "status", level: "level", action: "action", q: "q", sort: "sort", dir: "dir", small: "small" } as const;

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function parseCellView(sp: Params): CellView {
  const status = one(sp[VIEW_PARAMS.status])
    .split(",")
    .filter((s): s is ViewStatus => (VIEW_STATUSES as readonly string[]).includes(s));
  const level = one(sp[VIEW_PARAMS.level]);
  const action = one(sp[VIEW_PARAMS.action]);
  const sort = one(sp[VIEW_PARAMS.sort]);
  return {
    status: [...new Set(status)],
    level: level === "HIGH" || level === "MEDIUM" || level === "LOW" ? level : null,
    action: action === "CREATE" || action === "CHANGE" ? action : null,
    q: one(sp[VIEW_PARAMS.q]).slice(0, 100),
    sort: (SORT_KEYS as readonly string[]).includes(sort) ? (sort as SortKey) : null,
    dir: one(sp[VIEW_PARAMS.dir]) === "asc" ? "asc" : "desc",
    small: one(sp[VIEW_PARAMS.small]) === "1",
  };
}

/// What to write in the address for `view`: null removes the name, so the
/// default view has a clean address.
export function cellViewParams(view: CellView): Record<string, string | null> {
  return {
    [VIEW_PARAMS.status]: view.status.length ? VIEW_STATUSES.filter((s) => view.status.includes(s)).join(",") : null,
    [VIEW_PARAMS.level]: view.level,
    [VIEW_PARAMS.action]: view.action,
    [VIEW_PARAMS.q]: view.q.trim() ? view.q.trim() : null,
    [VIEW_PARAMS.sort]: view.sort,
    [VIEW_PARAMS.dir]: view.sort && view.dir === "asc" ? "asc" : null,
    [VIEW_PARAMS.small]: view.small ? "1" : null,
  };
}

export type ViewCellRow = {
  key: string;
  action: ViewAction;
  level: ViewLevel;
  status: ViewStatus;
  decided: number;
  pending: number;
  share: number | null;
  lowerBound: number | null;
  volume: number;
  autoErrorRate: number | null;
  /// Moved to automatic: always shown, so it can be sent back.
  promoted: boolean;
};

export type ViewGroupRow<C extends ViewCellRow = ViewCellRow> = {
  kind: string;
  /// The kind as the screen names it, for the search.
  label: string;
  best: ViewStatus;
  decided: number;
  share: number | null;
  lowerBound: number | null;
  volume: number;
  autoErrorRate: number | null;
  cells: C[];
};

/// Empty (nothing decided, nothing waiting) or small: hidden, unless it
/// was moved to automatic.
export function cellHidden(c: ViewCellRow, view: Pick<CellView, "small">): boolean {
  if (c.promoted) return false;
  if (c.decided === 0 && c.pending === 0) return true;
  return !view.small && c.decided < SMALL_CELL_DECISIONS;
}

export function cellMatches(c: ViewCellRow, view: Pick<CellView, "status" | "level" | "action">): boolean {
  if (view.status.length && !view.status.includes(c.status)) return false;
  if (view.level && c.level !== view.level) return false;
  if (view.action && c.action !== view.action) return false;
  return true;
}

type Sortable = { decided: number; share: number | null; lowerBound: number | null; volume: number; autoErrorRate: number | null };

/// By a column, an empty value (·) last either way; else the default.
function compare(a: Sortable & { rank: number; name: string }, b: Sortable & { rank: number; name: string }, view: Pick<CellView, "sort" | "dir">): number {
  if (view.sort) {
    const x = a[view.sort];
    const y = b[view.sort];
    if (x === null && y !== null) return 1;
    if (y === null && x !== null) return -1;
    const d = x === null || y === null ? 0 : view.dir === "asc" ? x - y : y - x;
    if (d) return d;
  }
  return a.rank - b.rank || b.volume - a.volume || a.name.localeCompare(b.name);
}

const LEVEL_ORDER: Record<ViewLevel, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export type ShownGroup<C extends ViewCellRow, G extends ViewGroupRow<C> = ViewGroupRow<C>> = G & {
  /// The cells to show under it, filtered, sorted.
  shown: C[];
  /// Matching the filters but hidden for being small or empty.
  hidden: number;
};

/// The kinds to show and, for each, the cells under it. A kind is shown
/// when the search finds it and at least one of its cells matches the
/// filters (shown or hidden for size).
export function shownGroups<C extends ViewCellRow, G extends ViewGroupRow<C>>(groups: G[], view: CellView): ShownGroup<C, G>[] {
  const q = view.q.trim().toLowerCase();
  const out: ShownGroup<C, G>[] = [];
  for (const g of groups) {
    if (q && !g.label.toLowerCase().includes(q) && !g.kind.toLowerCase().includes(q)) continue;
    const matching = g.cells.filter((c) => cellMatches(c, view));
    if (matching.length === 0) continue;
    const shown = matching
      .filter((c) => !cellHidden(c, view))
      .sort((a, b) =>
        compare(
          { ...a, rank: CELL_STATUS_RANK[a.status], name: `${a.action}${LEVEL_ORDER[a.level]}` },
          { ...b, rank: CELL_STATUS_RANK[b.status], name: `${b.action}${LEVEL_ORDER[b.level]}` },
          view
        )
      );
    out.push({ ...g, shown, hidden: matching.length - shown.length });
  }
  return out.sort((a, b) => compare({ ...a, rank: CELL_STATUS_RANK[a.best], name: a.label }, { ...b, rank: CELL_STATUS_RANK[b.best], name: b.label }, view));
}

/// A click on a column: a new column sorts from the biggest; the same one
/// flips; a third click goes back to the default order.
export function nextSort(view: Pick<CellView, "sort" | "dir">, key: SortKey): Pick<CellView, "sort" | "dir"> {
  if (view.sort !== key) return { sort: key, dir: "desc" };
  if (view.dir === "desc") return { sort: key, dir: "asc" };
  return { sort: null, dir: "desc" };
}
