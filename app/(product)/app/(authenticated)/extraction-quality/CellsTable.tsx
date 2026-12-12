"use client";
import { Fragment, useId, useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { StatusBadge } from "@/components/app/StatusBadge";
import {
  cellViewParams,
  DEFAULT_CELL_VIEW,
  nextSort,
  shownGroups,
  SMALL_CELL_DECISIONS,
  VIEW_STATUSES,
  type CellView,
  type SortKey,
  type ViewAction,
  type ViewCellRow,
  type ViewGroupRow,
  type ViewLevel,
  type ViewStatus,
} from "@/lib/quality-cell-view";
import { NO_REVIEW_FILTERS, reviewFiltersHref } from "@/lib/knowledge-review-filters";
import { CellPromotion, type CellPromotionWords } from "./CellPromotion";

// "איכות החילוץ", the cells table (12.12.2026, Ariel): one row per kind
// with its totals, the cells under it on a click, and filters and sorting
// that stay in the address. The page sends everything once; this only
// filters and sorts what it got (lib/quality-cell-view.ts), and writes the
// view with replaceState: no navigation, no read on the server.
//
// 12.12.2026: a pending count links to "אישורים" filtered to exactly those
// proposals (kind, and in a cell also new/update and review level), with
// "של כולם", since the count is everyone's. The header row stays in view
// while the rows scroll, and each header has a short explanation.
export type TableCell = ViewCellRow & {
  /// Of `pending`, how many the review queue shows (extractionQuality).
  inQueue: number;
  tier: "AUTO" | "QUICK" | "INDIVIDUAL";
  inBulk: number;
  autoApplied: number;
  /// null: can be moved to automatic; "promoted"; or why not.
  promotion: string | null;
  promote: CellPromotionWords | null;
  demote: CellPromotionWords | null;
};

export type TableGroup = ViewGroupRow<TableCell> & { bestCount: number; pending: number; inQueue: number; autoApplied: number };

type HintKey = "decided" | "asIs" | "lowerBound" | "tier" | "autoErrorRate";

const STATUS_TONE: Record<ViewStatus, "green" | "amber" | "gray" | "red"> = { auto: "gray", passes: "green", near: "amber", below: "red", notEnough: "gray" };
const LEVELS: ViewLevel[] = ["HIGH", "MEDIUM", "LOW"];
const ACTIONS: ViewAction[] = ["CREATE", "CHANGE"];

function mirror(view: CellView) {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(cellViewParams(view))) {
    if (v === null) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

export function CellsTable(props: {
  groups: TableGroup[];
  initialView: CellView;
  window: { days: number | null; since: string | null };
  /// The bar, worded by the page: decisions, and the lower bound as a percent.
  bar: { n: string; bar: string };
}) {
  const t = useTranslations("extractionQuality");
  const format = useFormatter();
  const [view, setView] = useState<CellView>(props.initialView);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const shown = useMemo(() => shownGroups<TableCell, TableGroup>(props.groups, view), [props.groups, view]);

  const update = (patch: Partial<CellView>) => {
    const next = { ...view, ...patch };
    setView(next);
    mirror(next);
  };
  const toggle = (kind: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });

  const pct = (v: number | null) => (v === null ? "·" : format.number(v, { style: "percent", maximumFractionDigits: 1 }));
  // Sticky against the table's own scroll box (below): an overflow-x
  // wrapper is a scroll container, so a header sticky against the page
  // would never stick. Opaque, above the rows.
  const th = "sticky top-0 z-10 whitespace-nowrap bg-white px-2 py-2 shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] text-start font-medium";
  const td = "px-2 py-2 font-jbmono text-[13px] text-app-text-primary";
  const isDefault = JSON.stringify(cellViewParams(view)) === JSON.stringify(cellViewParams(DEFAULT_CELL_VIEW));

  const hint = (key: HintKey | undefined, label: string) => (key ? <HeaderHint name={label} text={t(`cellsView.hints.${key}`, props.bar)} button={t("cellsView.hintButton", { name: label })} /> : null);
  const sortable = (key: SortKey, label: string, hintKey?: HintKey) => (
    <th className={th} aria-sort={view.sort === key ? (view.dir === "asc" ? "ascending" : "descending") : "none"} data-col={key}>
      <span className="inline-flex items-center gap-0.5">
        <button type="button" className="tap-area inline-flex items-center gap-1 hover:text-app-text-primary" onClick={() => update(nextSort(view, key))} data-sort={key}>
          {label}
          <span aria-hidden="true" className="text-[10px]">
            {view.sort === key ? (view.dir === "asc" ? "▲" : "▼") : ""}
          </span>
        </button>
        {hint(hintKey, label)}
      </span>
    </th>
  );
  const plain = (col: string, label: string, hintKey?: HintKey) => (
    <th className={th} data-col={col}>
      <span className="inline-flex items-center gap-0.5">
        {label}
        {hint(hintKey, label)}
      </span>
    </th>
  );
  const pendingCount = (pending: number, inQueue: number, href: string) => {
    if (pending === 0) return null;
    const link = (text: string) => (
      <a href={href} title={t("cellsView.pendingLinkTitle")} className="text-app-text-accent hover:underline" data-testid="cell-pending-link" data-count={inQueue}>
        {text}
      </a>
    );
    return (
      <span className="ms-1 font-sans text-xs text-app-text-tertiary">
        {inQueue === pending ? (
          link(t("cellsView.pendingOf", { count: pending }))
        ) : (
          <>
            {t("cellsView.pendingOf", { count: pending })}
            {inQueue > 0 && <> {link(t("cellsView.inQueue", { count: inQueue }))}</>}
            <span className="ms-0.5 cursor-help" title={t("cellsView.inQueueTitle", { count: pending - inQueue })} aria-label={t("cellsView.inQueueTitle", { count: pending - inQueue })}>
              *
            </span>
          </>
        )}
      </span>
    );
  };
  // Everyone's ("של כולם"): the counts here are not one person's.
  const queueHref = (kind: string, cell?: { action: ViewAction; level: ViewLevel }) =>
    reviewFiltersHref({ ...NO_REVIEW_FILTERS, kinds: [kind], action: cell?.action ?? null, level: cell?.level ?? null, everyone: true });

  return (
    <div className="mt-3 space-y-3">
      <p className="text-xs text-app-text-secondary" data-testid="cells-legend">
        {t("cellsView.legend", props.bar)}
      </p>

      <div className="flex flex-wrap items-end gap-3" data-testid="cells-filters">
        <fieldset className="text-sm text-app-text-secondary">
          <legend className="text-xs">{t("cellsView.status")}</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {VIEW_STATUSES.map((s) => {
              const on = view.status.includes(s);
              return (
                <label key={s} className={`tap-area cursor-pointer rounded-full border px-2.5 py-1 text-xs ${on ? "border-app-accent bg-app-accent text-white" : "border-app-border bg-white text-app-text-secondary"}`}>
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => update({ status: on ? view.status.filter((x) => x !== s) : [...view.status, s] })} />
                  {t(`statuses.${s}`)}
                </label>
              );
            })}
          </div>
        </fieldset>
        <label className="text-sm text-app-text-secondary">
          <span className="block text-xs">{t("cellsView.level")}</span>
          <select data-testid="cells-filter-level" value={view.level ?? ""} onChange={(e) => update({ level: (e.target.value || null) as ViewLevel | null })} className="mt-1 rounded-lg border border-app-border bg-white px-2 py-1.5 text-sm text-app-text-primary">
            <option value="">{t("cellsView.all")}</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(`levels.${l}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-app-text-secondary">
          <span className="block text-xs">{t("cellsView.action")}</span>
          <select data-testid="cells-filter-action" value={view.action ?? ""} onChange={(e) => update({ action: (e.target.value || null) as ViewAction | null })} className="mt-1 rounded-lg border border-app-border bg-white px-2 py-1.5 text-sm text-app-text-primary">
            <option value="">{t("cellsView.all")}</option>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {t(`cellsView.actions.${a}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-app-text-secondary">
          <span className="block text-xs">{t("cellsView.search")}</span>
          <input type="search" data-testid="cells-search" value={view.q} onChange={(e) => update({ q: e.target.value })} placeholder={t("cellsView.searchPlaceholder")} className="mt-1 w-44 rounded-lg border border-app-border bg-white px-2 py-1.5 text-sm text-app-text-primary" />
        </label>
        <label className="flex items-center gap-2 pb-1.5 text-xs text-app-text-secondary">
          <input type="checkbox" checked={view.small} onChange={(e) => update({ small: e.target.checked })} data-testid="cells-show-small" />
          {t("cellsView.showSmall", { n: SMALL_CELL_DECISIONS })}
        </label>
        {!isDefault && (
          <button type="button" className="tap-area pb-1.5 text-xs text-app-text-accent hover:underline" onClick={() => update(DEFAULT_CELL_VIEW)}>
            {t("cellsView.reset")}
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-app-text-tertiary">{t("cellsView.noMatch")}</p>
      ) : (
        // The scroll box in both directions, as tall as the screen allows:
        // the header row sticks to its top while the rows scroll, on a
        // phone too (the table is wider than a phone and scrolls sideways).
        <div className="relative max-h-[calc(100dvh-7rem)] overflow-auto overscroll-contain rounded-lg border border-app-border md:max-h-[calc(100dvh-9rem)]" data-testid="quality-cells-scroll">
          <table className="w-full min-w-[1000px] text-sm" data-testid="quality-cells">
            <thead data-testid="quality-cells-head">
              <tr className="text-xs text-app-text-secondary">
                {plain("kind", t("cells.kind"))}
                {sortable("decided", t("cells.decided"), "decided")}
                {sortable("share", t("cells.asIs"), "asIs")}
                {sortable("lowerBound", t("cells.lowerBound"), "lowerBound")}
                {plain("status", t("cells.status"))}
                {plain("tier", t("cells.tier"), "tier")}
                {sortable("volume", t("cellsView.volume"))}
                {plain("autoApplied", t("cells.autoApplied"))}
                {sortable("autoErrorRate", t("cells.autoErrorRate"), "autoErrorRate")}
                {plain("promotion", t("promotion.column"))}
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {shown.map((g) => {
                const expanded = open.has(g.kind);
                return (
                  <Fragment key={g.kind}>
                    <tr data-kind={g.kind} className="bg-white">
                      <td className="px-2 py-2">
                        <button type="button" className="tap-area inline-flex items-center gap-1.5 text-start font-medium text-app-text-primary hover:text-app-text-accent" aria-expanded={expanded} onClick={() => toggle(g.kind)} data-testid="cell-group-toggle">
                          <span aria-hidden="true" className="inline-block w-3 text-xs text-app-text-tertiary">
                            {expanded ? "▾" : "◂"}
                          </span>
                          <bdi>{g.label}</bdi>
                          <span className="text-xs font-normal text-app-text-tertiary">{t("cellsView.cellCount", { count: g.cells.length })}</span>
                        </button>
                      </td>
                      <td className={td}>{g.decided}</td>
                      <td className={td}>{pct(g.share)}</td>
                      <td className={td}>{pct(g.lowerBound)}</td>
                      <td className="px-2 py-2">
                        <StatusBadge label={t(`cellsView.best.${g.best}`, { count: g.bestCount })} tone={STATUS_TONE[g.best]} />
                      </td>
                      <td className="px-2 py-2" />
                      <td className={td}>
                        {g.volume}
                        {pendingCount(g.pending, g.inQueue, queueHref(g.kind))}
                      </td>
                      <td className={td}>{g.autoApplied}</td>
                      <td className={`${td} ${g.autoErrorRate !== null && g.autoErrorRate > 0 ? "text-app-warning" : ""}`}>{pct(g.autoErrorRate)}</td>
                      <td className="px-2 py-2" />
                    </tr>
                    {expanded &&
                      g.shown.map((c) => (
                        <tr key={c.key} data-cell={c.key} className="bg-app-neutral-soft/40">
                          <td className="py-2 pe-2 ps-7 text-app-text-secondary">{t("cellsView.cellLabel", { action: t(`cellsView.actions.${c.action}`), level: t(`levels.${c.level}`) })}</td>
                          <td className={td}>{c.decided}</td>
                          <td className={td}>{pct(c.share)}</td>
                          <td className={td}>{pct(c.lowerBound)}</td>
                          <td className="px-2 py-2">
                            {c.promoted ? <StatusBadge label={t("statuses.promoted")} tone="green" /> : <StatusBadge label={t(`statuses.${c.status}`)} tone={STATUS_TONE[c.status]} />}
                          </td>
                          <td className="px-2 py-2 text-app-text-secondary">{t(`tiers.${c.tier}`)}</td>
                          <td className={td}>
                            {c.volume}
                            {pendingCount(c.pending, c.inQueue, queueHref(g.kind, c))}
                          </td>
                          <td className={td}>{c.autoApplied}</td>
                          <td className={`${td} ${c.autoErrorRate !== null && c.autoErrorRate > 0 ? "text-app-warning" : ""}`}>{pct(c.autoErrorRate)}</td>
                          <td className="px-2 py-2 text-xs text-app-text-tertiary" data-promotion={c.promotion ?? "eligible"}>
                            {c.promote ? (
                              <CellPromotion mode="promote" cellKey={c.key} window={props.window} words={c.promote} />
                            ) : c.demote ? (
                              <CellPromotion mode="demote" cellKey={c.key} window={props.window} words={c.demote} />
                            ) : c.promotion && c.promotion !== "promoted" ? (
                              t(`promotion.blocked.${c.promotion as "auto" | "notHigh" | "noRevert" | "belowBar"}`)
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    {expanded && g.hidden > 0 && (
                      <tr data-hidden-cells={g.kind}>
                        <td colSpan={10} className="py-1.5 pe-2 ps-7 text-xs text-app-text-tertiary">
                          {t("cellsView.hidden", { count: g.hidden, n: SMALL_CELL_DECISIONS })}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/// A header's explanation: on hover (title), and on a tap or from the
/// keyboard (a button that opens a small box, read out as a tooltip).
function HeaderHint({ name, text, button }: { name: string; text: string; button: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label={button}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        title={text}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        className="tap-area inline-flex h-4 w-4 items-center justify-center rounded-full border border-app-border text-[10px] font-normal leading-none text-app-text-tertiary hover:text-app-text-primary"
        data-testid="cell-header-hint"
        data-hint-for={name}
      >
        ?
      </button>
      {open && (
        <span id={id} role="tooltip" className="absolute start-0 top-full z-20 mt-1 w-60 whitespace-normal rounded-lg border border-app-border bg-white p-2 text-start text-xs font-normal leading-snug text-app-text-primary shadow-md">
          {text}
        </span>
      )}
    </span>
  );
}
