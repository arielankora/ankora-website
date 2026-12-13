import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/app-auth/session";
import { canManageClients } from "@/lib/app-auth/permissions";
import { extractionQuality, qualityWindow } from "@/lib/app-domain/extraction-quality";
import { cellOverview, kindDemotions, type CellView } from "@/lib/app-domain/auto-center";
import { autoApplyOverview, countAutoReview } from "@/lib/app-domain/auto-apply";
import { AGE_BUCKETS, QUALITY_BAR, type OutcomeCounts } from "@/lib/proposal-quality";
import { AUTO_REVIEW_ALL_DAYS, AUTO_REVIEW_SAMPLE_PERCENT, CLIENT_ERROR_LIMIT, CLIENT_WINDOW_DAYS, GUIDE_REVIEW_DAYS, KIND_ERROR_LIMIT, KIND_WINDOW } from "@/lib/auto-apply";
import { AUTO_BAR, EVIDENCE_DAYS, RECENT_CHANGE_DAYS } from "@/lib/auto-cells";
import { CONFIDENCE_LEVELS } from "@/lib/knowledge-proposals";
import { NO_REVIEW_FILTERS, reviewFiltersHref } from "@/lib/knowledge-review-filters";
import { pauseAnchor } from "@/lib/approval-links";
import { kindKeyLabel } from "../knowledge/labels";
import { CellsTable, type TableGroup } from "./CellsTable";
import { CellOverride, type OverrideChoice } from "./CellOverride";
import { LiftPause } from "./LiftPause";
import { groupCellsByKind } from "@/lib/quality-cell-groups";
import { parseCellView } from "@/lib/quality-cell-view";

// "אישור אוטומטי" (13.12.2026, stage 5 of extraction quality, Ariel): every
// mechanism of automatic approval on one screen, for managers. Top to
// bottom: how much entered on its own this week, the cells in three
// groups (enter on their own, on the way, stay with a person, each with
// why in words), what moved this week, the active pauses with their lift,
// what waits for a look after entering, the safety rules, and the full
// detail of before ("איכות החילוץ", stage 4) collapsed at the end. The
// rule is lib/auto-cells.ts; the reads are lib/app-domain/auto-center.ts.

export const metadata = { robots: { index: false, follow: false } };

const WINDOW_CHOICES = [7, 30, 60, 90, 180] as const;

const OUTCOME_KEYS: (keyof OutcomeCounts)[] = ["asIs", "edited", "rejected", "alreadyInFile", "alreadyDone", "toTask"];

/// The rows of a group shown before "עוד".
const GROUP_SHOWN = 12;

const DAY = 86_400_000;

type SearchParams = Record<string, string | string[] | undefined>;

export default async function ExtractionQualityPage(props: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  if (!canManageClients(user.role)) notFound();
  const sp = await props.searchParams;
  const since = typeof sp.since === "string" ? sp.since : "";
  const sinceParam = /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : null;
  const daysParam = Number(typeof sp.days === "string" ? sp.days : NaN);
  const window = qualityWindow({ days: Number.isFinite(daysParam) ? daysParam : null, since: sinceParam ? new Date(`${sinceParam}T00:00:00Z`) : null });
  const now = window.until;
  const [report, overview, controls, awaiting] = await Promise.all([extractionQuality(user, window), cellOverview(now), autoApplyOverview(user), countAutoReview(user)]);
  const demotions = await kindDemotions(overview.cells);
  const [t, tk, tc, format] = await Promise.all([getTranslations("extractionQuality"), getTranslations("knowledge"), getTranslations("extractionQuality.center"), getFormatter()]);

  const pct = (v: number | null) => (v === null ? "·" : format.number(v, { style: "percent", maximumFractionDigits: 1 }));
  const share = (part: number, whole: number) => (whole ? pct(part / whole) : "·");
  const num = (v: number | null) => (v === null ? "·" : format.number(v, { maximumFractionDigits: 1 }));
  const day = (d: Date) => format.dateTime(d, { day: "numeric", month: "numeric", year: "numeric" });
  const short = (d: Date) => format.dateTime(d, { day: "numeric", month: "numeric" });
  const level = (l: string) => t(`levels.${l as "HIGH" | "MEDIUM" | "LOW"}`);
  const th = "whitespace-nowrap px-2 py-2 text-start font-medium";
  const td = "px-2 py-2 font-jbmono text-[13px] text-app-text-primary";

  // ---- This week, and the eight before it (by arrival; tasks are in no cell).
  const arrivals = overview.rows.filter((r) => r.target !== "TASK");
  const weekOf = (back: number) => {
    const end = now.getTime() - back * 7 * DAY;
    const rows = arrivals.filter((r) => r.createdAt.getTime() <= end && r.createdAt.getTime() > end - 7 * DAY);
    const auto = rows.filter((r) => r.autoApplied);
    return { start: new Date(end - 7 * DAY), arrived: rows.length, auto: auto.length, errors: auto.filter((r) => r.autoErrorAt).length };
  };
  const week = weekOf(0);
  const trend = Array.from({ length: 8 }, (_, i) => weekOf(7 - i));

  // ---- The cells, in words.
  const cellName = (c: Pick<CellView, "kind" | "action" | "level">) => tc("cell.label", { kind: kindKeyLabel(tk, c.kind), action: tc(`actions.${c.action}`), level: tc(`levels.${c.level}`) });
  const cellNameOfKey = (key: string) => {
    const [kind, action, lvl] = key.split("|");
    return cellName({ kind, action: action as "CREATE" | "CHANGE", level: lvl as "HIGH" | "MEDIUM" | "LOW" });
  };
  const whyText = (c: CellView): string | null => {
    const w = c.why;
    if (!w) return null;
    switch (w.code) {
      case "belowBar":
        return tc("why.belowBar", { bad: w.bad, total: w.total });
      case "kindPause":
        return tc("why.kindPause", { date: c.evidenceFrom ? short(c.evidenceFrom) : "", errors: w.errors, counted: w.counted });
      case "notEligible":
        return tc("why.notEligible");
      case "manager":
        return tc("why.manager");
      case "forcedManual":
        return tc("why.forcedManual");
    }
  };
  const sourceText = (c: CellView) => (c.override === "FORCE_AUTO" ? tc("source.FORCE_AUTO") : tc(`source.${c.source}`));
  const numbers = (c: CellView) =>
    tc("override.numbers", { cell: cellName(c), good: c.evidence.good, bad: c.evidence.bad, lb: pct(c.evidence.good + c.evidence.bad ? c.evidence.lowerBound : null), ub: pct(c.evidence.good + c.evidence.bad ? c.evidence.upperBound : null), days: EVIDENCE_DAYS });
  const choicesOf = (c: CellView): OverrideChoice[] => {
    const out: OverrideChoice[] = [];
    const base = { confirm: tc("override.confirm"), done: tc("override.done") };
    if (c.override !== "FORCE_MANUAL") out.push({ value: "FORCE_MANUAL", label: tc("override.forceManual"), title: tc("override.forceManualTitle"), body: `${numbers(c)} ${tc("override.forceManualBody")}`, ...base });
    if (c.override !== "FORCE_AUTO" && c.eligible) out.push({ value: "FORCE_AUTO", label: tc("override.forceAuto"), title: tc("override.forceAutoTitle"), body: `${numbers(c)} ${tc("override.forceAutoBody", { days: AUTO_REVIEW_ALL_DAYS, sample: AUTO_REVIEW_SAMPLE_PERCENT })}`, ...base });
    if (c.override) out.push({ value: null, label: tc("override.clear"), title: tc("override.clearTitle"), body: `${numbers(c)} ${tc("override.clearBody")}`, ...base });
    return out;
  };
  const overrideWords = { menu: tc("override.menu"), cancel: tc("override.cancel"), saving: tc("override.saving"), failed: tc("override.failed") };
  const queueHref = (c: CellView) => reviewFiltersHref({ ...NO_REVIEW_FILTERS, kinds: [c.kind], action: c.action, level: c.level, everyone: true });

  // Hidden: no proposal in the last 90 days, unless a manager holds it.
  const shown = overview.cells.filter((c) => c.arrived > 0 || c.pending > 0 || c.override);
  const autoCells = shown.filter((c) => c.group === "auto").sort((a, b) => b.weekly - a.weekly || a.key.localeCompare(b.key));
  const onTheWay = shown.filter((c) => c.group === "onTheWay").sort((a, b) => b.weekly - a.weekly || (a.cleanNeeded ?? 1e9) - (b.cleanNeeded ?? 1e9) || a.key.localeCompare(b.key));
  const manual = shown.filter((c) => c.group === "manual").sort((a, b) => b.weekly - a.weekly || a.key.localeCompare(b.key));

  const autoLine = (c: CellView) => {
    if (c.trialUntil) return `${tc("cell.trial", { date: short(c.trialUntil) })} · ${tc("cell.errorsOf", { errors: c.autoErrors, count: c.autoApplied })}`;
    return c.autoApplied ? tc("cell.stable", { rate: pct(c.autoErrors / c.autoApplied) }) : tc("cell.notYet");
  };

  const cellRow = (c: CellView, detail: React.ReactNode) => (
    <li key={c.key} className="flex flex-wrap items-start justify-between gap-2 py-2" data-testid="auto-cell" data-cell={c.key} data-group={c.group}>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-app-text-primary">
          <bdi>{cellName(c)}</bdi>
          {detail && <span className="text-app-text-secondary"> · {detail}</span>}
        </p>
        <p className="mt-0.5 text-xs text-app-text-tertiary">
          {tc("cell.evidence", { good: c.evidence.good, total: c.evidence.good + c.evidence.bad, days: EVIDENCE_DAYS })} · {tc("cell.weekly", { n: num(c.weekly) })}
          {c.pending > 0 && (
            <>
              {" · "}
              {c.inQueue > 0 ? (
                <a href={queueHref(c)} className="text-app-text-accent hover:underline" data-testid="auto-cell-pending" data-count={c.inQueue}>
                  {tc("cell.pending", { count: c.inQueue })}
                </a>
              ) : (
                tc("cell.pending", { count: c.pending })
              )}
            </>
          )}
        </p>
      </div>
      <CellOverride cellKey={c.key} choices={choicesOf(c)} words={overrideWords} />
    </li>
  );

  const group = (id: "auto" | "onTheWay" | "manual", cells: CellView[], detail: (c: CellView) => React.ReactNode) => (
    <section className="rounded-2xl border border-app-border bg-white p-5" data-testid={`auto-group-${id}`}>
      <h2 className="text-sm font-medium text-app-text-primary">{tc(`groups.${id}.title`, { count: cells.length })}</h2>
      <p className="mt-1 text-xs text-app-text-secondary">{tc(`groups.${id}.about`, { bar: pct(AUTO_BAR) })}</p>
      {cells.length === 0 ? (
        <p className="mt-3 text-sm text-app-text-tertiary">{tc("groups.empty")}</p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-app-border">{cells.slice(0, GROUP_SHOWN).map((c) => cellRow(c, detail(c)))}</ul>
          {cells.length > GROUP_SHOWN && (
            <details className="mt-1" data-testid={`auto-group-${id}-more`}>
              <summary className="tap-area cursor-pointer text-xs text-app-text-accent">{tc("groups.more", { count: cells.length - GROUP_SHOWN })}</summary>
              <ul className="divide-y divide-app-border">{cells.slice(GROUP_SHOWN).map((c) => cellRow(c, detail(c)))}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );

  const liftWords = { lift: tc("pauses.lift"), lifting: tc("pauses.lifting"), lifted: tc("pauses.lifted"), failed: tc("pauses.failed") };
  const fieldsLine = (fields: { field: string; count: number }[]) =>
    fields.length ? tc("pauses.fields", { fields: fields.map((f) => (tk.has(`auto.errorFields.${f.field}` as never) ? tk(`auto.errorFields.${f.field}` as never) : f.field)).join(", ") }) : null;

  // ---- The detail of before (stage 4), collapsed.
  const cellOf = new Map(report.cells.map((c) => [c.key, c]));
  const tableGroups: TableGroup[] = groupCellsByKind(report.cells).map((g) => ({
    kind: g.kind,
    label: kindKeyLabel(tk, g.kind),
    best: g.best,
    bestCount: g.bestCount,
    decided: g.decided,
    share: g.share,
    lowerBound: g.lowerBound,
    volume: g.volume,
    pending: g.pending,
    inQueue: g.cellKeys.reduce((n, key) => n + (cellOf.get(key)?.inQueue ?? 0), 0),
    autoApplied: g.autoApplied,
    autoErrorRate: g.autoErrorRate,
    cells: g.cellKeys.map((key) => {
      const c = cellOf.get(key)!;
      return {
        key: c.key,
        action: c.action,
        level: c.level,
        status: c.status,
        decided: c.decided,
        pending: c.pending,
        inQueue: c.inQueue,
        share: c.share,
        lowerBound: c.lowerBound,
        volume: c.volume,
        autoErrorRate: c.autoErrorRate,
        promoted: false,
        tier: c.tier,
        inBulk: c.inBulk,
        autoApplied: c.autoApplied,
      };
    }),
  }));
  const detailsOpen = Boolean(sp.days || sp.since || sp.st || sp.lv || sp.ac || sp.q || sp.sort || sp.small);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-medium text-app-text-primary">{t("title")}</h1>
        <p className="mt-1 text-sm text-app-text-secondary">
          {tc("intro")}{" "}
          <Link href="/app/approvals?tab=knowledge" className="text-app-text-accent hover:underline">
            {t("toReview")}
          </Link>
        </p>
        {controls && !controls.enabled && <p className="mt-2 text-sm text-app-warning">{tc("switchOff")}</p>}
      </div>

      <section className="rounded-2xl border border-app-border bg-white p-5" data-testid="auto-status">
        <p className="text-base text-app-text-primary">
          {week.arrived === 0
            ? tc("status.none")
            : tc("status.line", { pct: pct(week.auto / week.arrived), auto: week.auto, arrived: week.arrived, waited: week.arrived - week.auto, errors: pct(week.auto ? week.errors / week.auto : null) })}
        </p>
        <div className="mt-3">
          <p className="text-xs text-app-text-secondary" id="auto-trend-title">
            {tc("status.trend")}
          </p>
          <ul className="mt-2 flex h-16 items-end gap-1.5" aria-labelledby="auto-trend-title" data-testid="auto-trend">
            {trend.map((w) => {
              const p = w.arrived ? w.auto / w.arrived : 0;
              const label = tc("status.week", { date: short(w.start), pct: pct(w.arrived ? p : null), auto: w.auto, arrived: w.arrived });
              return (
                <li key={w.start.toISOString()} className="flex h-full flex-1 flex-col justify-end" title={label}>
                  <span className="sr-only">{label}</span>
                  <span aria-hidden="true" className="block w-full rounded-t bg-app-accent" style={{ height: `${Math.max(p * 100, w.arrived ? 4 : 1)}%`, opacity: w.arrived ? 1 : 0.25 }} />
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {group("auto", autoCells, (c) => (
        <>
          {autoLine(c)} · {sourceText(c)}
        </>
      ))}
      {group("onTheWay", onTheWay, (c) => (c.cleanNeeded === null ? null : tc("cell.cleanNeeded", { count: c.cleanNeeded })))}
      {group("manual", manual, (c) => whyText(c))}

      <section className="rounded-2xl border border-app-border bg-white p-5" data-testid="auto-changes">
        <h2 className="text-sm font-medium text-app-text-primary">{tc("changes.title", { days: RECENT_CHANGE_DAYS })}</h2>
        {overview.changes.length === 0 ? (
          <p className="mt-2 text-sm text-app-text-tertiary">{tc("changes.none")}</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {overview.changes.map((ch, i) => (
              <li key={`${ch.key}-${i}`} data-testid="auto-change" data-change={ch.change} className="text-app-text-primary">
                <span className={ch.change === "PROMOTE" ? "text-app-success" : "text-app-warning"}>{tc(`changes.${ch.change}`)}</span> <bdi>{cellNameOfKey(ch.key)}</bdi>
                <span className="text-xs text-app-text-tertiary">
                  {" · "}
                  {tc(`changes.by.${ch.by === "KIND_PAUSE" || ch.by === "MANAGER" ? ch.by : "RULE"}`)} · {short(ch.at)}
                  {ch.reason?.code === "belowBar" && <> · {tc("why.belowBar", { bad: ch.reason.bad, total: ch.reason.total })}</>}
                  {ch.reason?.code === "kindPause" && <> · {tc("why.kindPauseShort", { errors: ch.reason.errors, counted: ch.reason.counted })}</>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-app-border bg-white p-5" data-testid="auto-pauses">
        <h2 className="text-sm font-medium text-app-text-primary">{tc("pauses.title")}</h2>
        {(controls?.pauses.length ?? 0) === 0 && demotions.length === 0 ? (
          <p className="mt-2 text-sm text-app-text-tertiary">{tc("pauses.none")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-app-border">
            {controls?.pauses.map((p) => {
              const label = p.kindKey ? kindKeyLabel(tk, p.kindKey) : (p.clientName ?? tc("pauses.clientFallback"));
              const fields = fieldsLine(p.breakdown.topFields);
              return (
                <li key={p.id} id={pauseAnchor(p.id)} className="flex flex-wrap items-start justify-between gap-3 py-2.5 scroll-mt-24 target:bg-app-accent-soft" data-testid="auto-pause" data-scope={p.scope}>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-app-text-primary">
                      {p.scope === "KIND" ? tc("pauses.kind") : tc("pauses.client")} <bdi>{label}</bdi>
                    </p>
                    <p className="mt-0.5 text-xs text-app-text-tertiary">
                      <bdi>{p.reason}</bdi> · {tc("pauses.since", { date: day(p.since) })}
                    </p>
                    {fields && <p className="mt-0.5 text-xs text-app-text-secondary">{fields}</p>}
                    <p className="mt-0.5 text-xs text-app-text-secondary">{tc("pauses.bar", { decisions: p.decisions, approvedAsIs: p.approvedAsIs, lowerBound: pct(p.lowerBound) })}</p>
                  </div>
                  <LiftPause id={p.id} words={{ ...liftWords, lifted: tc("pauses.lifted", { label }) }} />
                </li>
              );
            })}
            {demotions.map((d) => {
              const fields = d.breakdown ? fieldsLine(d.breakdown.topFields) : null;
              return (
                <li key={d.pauseId ?? d.cells[0].key} className="py-2.5" data-testid="auto-kind-demotion">
                  <p className="text-sm text-app-text-primary">
                    <bdi>{d.pauseKey ? kindKeyLabel(tk, d.pauseKey) : cellName(d.cells[0])}</bdi>
                    {": "}
                    {tc("pauses.demotion", { date: day(d.at), errors: d.errors, counted: d.counted })}
                  </p>
                  <p className="mt-0.5 text-xs text-app-text-secondary">{d.cells.map((c) => `${cellName(c)} (${c.cleanNeeded === null ? "" : tc("cell.cleanNeeded", { count: c.cleanNeeded })})`).join("; ")}</p>
                  {fields && <p className="mt-0.5 text-xs text-app-text-secondary">{fields}</p>}
                  <p className="mt-0.5 text-xs text-app-text-tertiary">{tc("pauses.comesBack")}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-app-border bg-white p-5" data-testid="auto-awaiting">
        <h2 className="text-sm font-medium text-app-text-primary">{tc("awaiting.title")}</h2>
        <p className="mt-1 text-sm text-app-text-secondary">
          {tc("awaiting.count", { count: awaiting })}{" "}
          {awaiting > 0 && (
            <Link href="/app/approvals?tab=knowledge" className="text-app-text-accent hover:underline">
              {tc("awaiting.link")}
            </Link>
          )}
        </p>
      </section>

      <section className="rounded-2xl border border-app-border bg-white p-5" data-testid="auto-safety">
        <h2 className="text-sm font-medium text-app-text-primary">{tc("safety.title")}</h2>
        <ul className="mt-2 list-disc space-y-1 ps-5 text-sm text-app-text-secondary">
          <li>{tc("safety.bar", { bar: pct(AUTO_BAR), days: EVIDENCE_DAYS })}</li>
          <li>{tc("safety.evidence")}</li>
          <li>{tc("safety.trial", { days: AUTO_REVIEW_ALL_DAYS, sample: AUTO_REVIEW_SAMPLE_PERCENT })}</li>
          <li>{tc("safety.guide", { days: GUIDE_REVIEW_DAYS })}</li>
          <li>{tc("safety.always")}</li>
          <li>{tc("safety.never")}</li>
          <li>{tc("safety.brakes", { kindErrors: KIND_ERROR_LIMIT, kindWindow: KIND_WINDOW, clientErrors: CLIENT_ERROR_LIMIT, clientDays: CLIENT_WINDOW_DAYS })}</li>
          <li>{tc("safety.nightly")}</li>
        </ul>
      </section>

      <details className="group rounded-2xl border border-app-border bg-white p-5" open={detailsOpen} data-testid="auto-details">
        <summary className="tap-area cursor-pointer text-sm font-medium text-app-text-primary" data-testid="auto-details-toggle">
          {tc("details")}
        </summary>
        <div className="mt-4 space-y-6">
          <form method="get" className="flex flex-wrap items-end gap-3 rounded-2xl border border-app-border bg-white p-4" data-testid="quality-window">
            <label className="text-sm text-app-text-secondary">
              <span className="block text-xs">{t("window.days")}</span>
              <select name="days" defaultValue={String(window.days ?? "")} className="mt-1 rounded-lg border border-app-border bg-white px-2 py-1.5 text-sm text-app-text-primary">
                {window.days === null && <option value="">{t("window.sinceChosen")}</option>}
                {WINDOW_CHOICES.map((d) => (
                  <option key={d} value={String(d)}>
                    {t("window.lastDays", { days: d })}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-app-text-secondary">
              <span className="block text-xs">{t("window.since")}</span>
              <input type="date" name="since" defaultValue={sinceParam ?? ""} className="mt-1 rounded-lg border border-app-border bg-white px-2 py-1.5 text-sm text-app-text-primary" />
            </label>
            <button type="submit" className="tap-area rounded-lg bg-app-accent px-3 py-1.5 text-sm font-medium text-white">
              {t("window.show")}
            </button>
            <p className="w-full text-xs text-app-text-tertiary">
              {t("window.showing", { from: day(window.since), to: day(window.until), measured: report.measured })}
              {report.levelComputed > 0 && <> {t("window.levelComputed", { count: report.levelComputed })}</>}
            </p>
          </form>

          <section className="grid gap-3 sm:grid-cols-3" data-testid="quality-overall">
            {(["all", "high", "rest"] as const).map((k) => {
              const s = report.overall[k];
              return (
                <div key={k} className="rounded-2xl border border-app-border bg-white p-5">
                  <p className="text-sm font-medium text-app-text-primary">{t(`overall.${k}`)}</p>
                  <p className="mt-2 font-jbmono text-2xl text-app-text-primary">{pct(s.share)}</p>
                  <p className="mt-1 text-xs text-app-text-secondary">{t("overall.of", { n: s.decided, lb: pct(s.lowerBound) })}</p>
                </div>
              );
            })}
          </section>

          <section className="rounded-2xl border border-app-border bg-white p-5">
            <h2 className="text-sm font-medium text-app-text-primary">{t("cells.title")}</h2>
            <p className="mt-1 text-xs text-app-text-secondary">{t("cells.about")}</p>
            {report.cells.length === 0 ? (
              <p className="mt-3 text-sm text-app-text-tertiary">{t("none")}</p>
            ) : (
              <CellsTable groups={tableGroups} initialView={parseCellView(sp)} bar={{ bar: pct(QUALITY_BAR) }} />
            )}
            <p className="mt-3 text-xs text-app-text-tertiary">{t("cells.legend")}</p>
          </section>

          <section className="rounded-2xl border border-app-border bg-white p-5">
            <h2 className="text-sm font-medium text-app-text-primary">{t("approvers.title")}</h2>
            <p className="mt-1 text-xs text-app-text-secondary">{t("approvers.about")}</p>
            {report.approvers.length === 0 ? (
              <p className="mt-3 text-sm text-app-text-tertiary">{t("none")}</p>
            ) : (
              <div className="relative mt-3 overflow-x-auto">
                <table className="w-full min-w-[960px] text-sm" data-testid="quality-approvers">
                  <thead>
                    <tr className="border-b border-app-border text-xs text-app-text-secondary">
                      <th className={th}>{t("approvers.person")}</th>
                      <th className={th}>{t("approvers.decisions")}</th>
                      {OUTCOME_KEYS.map((k) => (
                        <th key={k} className={th}>
                          {t(`outcomes.${k}`)}
                        </th>
                      ))}
                      <th className={th}>{t("approvers.individually")}</th>
                      <th className={th}>{t("approvers.inBulk")}</th>
                      <th className={th}>{t("approvers.medianHours")}</th>
                      <th className={th}>{t("approvers.reviewedOk")}</th>
                      <th className={th}>{t("approvers.reverts")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {report.approvers.map((a) => (
                      <tr key={a.person}>
                        <td dir="auto" className="px-2 py-2 text-app-text-primary">
                          {a.name ?? t("approvers.unknown")}
                        </td>
                        <td className={td}>{a.decisions}</td>
                        {OUTCOME_KEYS.map((k) => (
                          <td key={k} className={td}>
                            {share(a.outcomes[k], a.decisions)}
                          </td>
                        ))}
                        <td className={td}>{a.individually}</td>
                        <td className={td}>{a.inBulk}</td>
                        <td className={td}>{num(a.medianHoursToDecision)}</td>
                        <td className={td}>{a.reviewedOk}</td>
                        <td className={td}>{a.reverts}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-app-border bg-white p-5" data-testid="quality-queue">
            <h2 className="text-sm font-medium text-app-text-primary">{t("queue.title", { count: report.queue.pending })}</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {AGE_BUCKETS.map((b) => (
                <div key={b} className="rounded-xl border border-app-border p-4">
                  <p className="text-xs text-app-text-secondary">{t(`queue.ages.${b}`)}</p>
                  <p className={`mt-1 font-jbmono text-xl ${b === "over21" && report.queue.byAge[b] > 0 ? "text-app-warning" : "text-app-text-primary"}`}>{report.queue.byAge[b]}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-app-text-secondary">
              {t("queue.byLevel", { high: report.queue.byLevel.HIGH, medium: report.queue.byLevel.MEDIUM, low: report.queue.byLevel.LOW })}
            </p>
            <div className="mt-4 grid gap-6 lg:grid-cols-2">
              <div className="relative overflow-x-auto">
                <h3 className="text-xs font-medium text-app-text-secondary">{t("queue.byClient")}</h3>
                {report.queue.byClient.length === 0 ? (
                  <p className="mt-2 text-sm text-app-text-tertiary">{t("queue.empty")}</p>
                ) : (
                  <table className="mt-2 w-full min-w-[320px] text-sm">
                    <thead>
                      <tr className="border-b border-app-border text-xs text-app-text-secondary">
                        <th className={th}>{t("queue.client")}</th>
                        <th className={th}>{t("queue.pending")}</th>
                        <th className={th}>{t("queue.oldestDays")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-app-border">
                      {report.queue.byClient.map((c) => (
                        <tr key={c.clientId}>
                          <td dir="auto" className="px-2 py-2">
                            <Link href={`/app/approvals?tab=knowledge&clientId=${encodeURIComponent(c.clientId)}`} className="tap-area text-app-text-primary hover:text-app-text-accent">
                              {c.name ?? t("queue.unknownClient")}
                            </Link>
                          </td>
                          <td className={td}>{c.pending}</td>
                          <td className={td}>{c.oldestDays}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="relative overflow-x-auto">
                <h3 className="text-xs font-medium text-app-text-secondary">{t("queue.weekly")}</h3>
                <table className="mt-2 w-full min-w-[320px] text-sm" data-testid="quality-weeks">
                  <thead>
                    <tr className="border-b border-app-border text-xs text-app-text-secondary">
                      <th className={th}>{t("queue.week")}</th>
                      <th className={th}>{t("queue.intake")}</th>
                      <th className={th}>{t("queue.humanDecisions")}</th>
                      <th className={th}>{t("queue.autoApplied")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border">
                    {report.queue.weeks.map((w) => (
                      <tr key={w.weekStart.toISOString()}>
                        <td className="whitespace-nowrap px-2 py-2 text-app-text-secondary">{t("queue.weekOf", { date: day(w.weekStart) })}</td>
                        <td className={td}>{w.intake}</td>
                        <td className={td}>{w.humanDecisions}</td>
                        <td className={td}>{w.autoApplied}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-app-border bg-white p-5" data-testid="quality-tasks">
            <h2 className="text-sm font-medium text-app-text-primary">{t("tasks.title")}</h2>
            <p className="mt-1 text-xs text-app-text-secondary">{t("tasks.about")}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-app-border p-4">
                <p className="text-xs text-app-text-secondary">{t("tasks.total")}</p>
                <p className="mt-1 font-jbmono text-xl text-app-text-primary">{report.tasks.total}</p>
              </div>
              <div className="rounded-xl border border-app-border p-4">
                <p className="text-xs text-app-text-secondary">{t("tasks.pending")}</p>
                <p className="mt-1 font-jbmono text-xl text-app-text-primary">{report.tasks.pending}</p>
                <p className="mt-1 text-xs text-app-text-tertiary">{t("tasks.oldest", { days: num(report.tasks.oldestPendingDays), median: num(report.tasks.medianPendingDays) })}</p>
              </div>
              <div className="rounded-xl border border-app-border p-4">
                <p className="text-xs text-app-text-secondary">{t("tasks.rejectRate")}</p>
                <p className="mt-1 font-jbmono text-xl text-app-text-primary">{pct(report.tasks.rejectRate)}</p>
                <p className="mt-1 text-xs text-app-text-tertiary">{t("tasks.ofDecided", { n: report.tasks.decided })}</p>
              </div>
              <div className="rounded-xl border border-app-border p-4">
                <p className="text-xs text-app-text-secondary">{t("tasks.outcomesTitle")}</p>
                <ul className="mt-1 space-y-0.5 text-xs text-app-text-secondary">
                  {[...OUTCOME_KEYS, "expired" as const].map((k) => (
                    <li key={k}>
                      {t(`outcomes.${k}`)}: <span className="font-jbmono text-app-text-primary">{report.tasks.outcomes[k]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="mt-3 rounded-xl border border-app-border p-4" data-testid="quality-follow-through">
              <p className="text-xs text-app-text-secondary">{t("tasks.followThrough", { opened: report.tasks.followThrough.opened })}</p>
              <p className="mt-1 text-sm text-app-text-primary">
                {t("tasks.followThroughOutcomes", {
                  done: report.tasks.followThrough.outcomes.DONE,
                  open: report.tasks.followThrough.outcomes.OPEN,
                  cancelled: report.tasks.followThrough.outcomes.CANCELLED,
                  median: num(report.tasks.followThrough.medianDaysToDone),
                })}
              </p>
            </div>
          </section>

          <p className="text-xs text-app-text-tertiary">
            {t("levelsNote", { levels: CONFIDENCE_LEVELS.map(level).join(", ") })}
          </p>
        </div>
      </details>
    </div>
  );
}
