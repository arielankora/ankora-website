"use client";
import { useRef } from "react";
import { useTranslations } from "next-intl";
import { AGE_OPTIONS, NO_REVIEW_FILTERS, reviewFiltersHref, type ReviewFilters } from "@/lib/knowledge-review-filters";
import { sourceKindLabel } from "./labels";

// The filter bar on "ממתין לאישור"
// (claude/knowledge-review-filters-spec-2026-10-17.md).
//
// Same navigation rule as TaskFilters, for the same reason: a real
// `<form method="get">` and plain `<a href>`, never the router. A
// router navigation can be dropped and leave the screen unchanged; a
// document navigation cannot. The screen behind this is a Server
// Component that reads the URL, so the URL is the only state here.
//
// One line: client, kind and "needs attention" are always in view.
// Source, sender and age wait under "עוד", open when one of them is set.
// New or update, and the review level (12.12.2026), have no control of
// their own: a link from "איכות החילוץ" sets them, and they show as chips
// that take them off.

export type FilterOption = { value: string; label: string; count: number };

const CHIP = "tap-area inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-[12.5px] transition-colors";
const CHIP_OFF = "border-app-border bg-white text-app-text-secondary hover:border-gold/60 hover:text-app-text-primary";
const CHIP_ON = "border-gold bg-gold/10 font-medium text-app-text-primary";

export function ReviewFilterBar({
  filters,
  clients,
  kinds,
  sources,
  people,
  attentionCount,
}: {
  filters: ReviewFilters;
  clients: FilterOption[];
  kinds: FilterOption[];
  sources: FilterOption[];
  people: FilterOption[];
  attentionCount: number;
}) {
  const t = useTranslations("knowledge.filters");
  const tk = useTranslations("knowledge");
  const formRef = useRef<HTMLFormElement>(null);
  const submit = () => formRef.current?.requestSubmit();
  const toggleKind = (k: string) =>
    reviewFiltersHref({ ...filters, kinds: filters.kinds.includes(k) ? filters.kinds.filter((x) => x !== k) : [...filters.kinds, k] });
  const more = !!filters.source || !!filters.by || filters.age !== null;
  const any = more || !!filters.clientId || filters.kinds.length > 0 || filters.attention || !!filters.action || !!filters.level;

  // A client chosen by link that has nothing waiting is still shown as
  // chosen, so the select never claims "all clients" while one is set.
  const clientOptions = filters.clientId && !clients.some((c) => c.value === filters.clientId)
    ? [...clients, { value: filters.clientId, label: t("chosenClient"), count: 0 }]
    : clients;

  return (
    <form ref={formRef} method="get" action="/app/approvals" aria-label={t("ariaLabel")} className="space-y-2.5">
      {/* The review screen is a tab of "אישורים" (20.10.2026). */}
      <input type="hidden" name="tab" value="knowledge" />
      {/* What the chips own, carried so a select change keeps them. */}
      {filters.kinds.map((k) => (
        <input key={k} type="hidden" name="kind" value={k} />
      ))}
      {filters.attention && <input type="hidden" name="attention" value="1" />}
      {filters.action && <input type="hidden" name="action" value={filters.action} />}
      {filters.level && <input type="hidden" name="level" value={filters.level} />}
      {filters.everyone && <input type="hidden" name="scope" value="all" />}

      <div className="flex flex-wrap items-center gap-2">
        <Select
          label={t("client")}
          name="clientId"
          value={filters.clientId ?? ""}
          options={[{ value: "", label: t("allClients") }, ...clientOptions.map((c) => ({ value: c.value, label: c.count ? t("optionCount", { label: c.label, count: c.count }) : c.label }))]}
          onChange={submit}
        />

        {attentionCount > 0 || filters.attention ? (
          <a
            href={reviewFiltersHref({ ...filters, attention: !filters.attention })}
            aria-current={filters.attention ? "true" : undefined}
            title={t("attentionHint")}
            className={`${CHIP} ${filters.attention ? CHIP_ON : CHIP_OFF}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${filters.attention ? "bg-gold" : "bg-app-warning"}`} aria-hidden />
            {t("attention")} <span className="text-app-text-tertiary">{attentionCount}</span>
          </a>
        ) : null}

        <span className="mx-1 hidden h-5 w-px bg-app-border sm:block" aria-hidden />

        {kinds.map((k) => {
          const on = filters.kinds.includes(k.value);
          return (
            <a key={k.value} href={toggleKind(k.value)} aria-current={on ? "true" : undefined} className={`${CHIP} ${on ? CHIP_ON : CHIP_OFF}`}>
              {k.label} <span className="text-app-text-tertiary">{k.count}</span>
            </a>
          );
        })}
        {/* A kind chosen by link that has nothing left still shows, so it can be turned off. */}
        {filters.kinds
          .filter((k) => !kinds.some((o) => o.value === k))
          .map((k) => (
            <a key={k} href={toggleKind(k)} aria-current="true" className={`${CHIP} ${CHIP_ON}`}>
              {k} <span className="text-app-text-tertiary">0</span>
            </a>
          ))}
        {filters.action && (
          <a href={reviewFiltersHref({ ...filters, action: null })} aria-current="true" title={t("remove", { label: t(`actions.${filters.action}`) })} className={`${CHIP} ${CHIP_ON}`} data-testid="review-filter-action">
            {t(`actions.${filters.action}`)} <span aria-hidden="true" className="text-app-text-tertiary">×</span>
          </a>
        )}
        {filters.level && (
          <a href={reviewFiltersHref({ ...filters, level: null })} aria-current="true" title={t("remove", { label: t(`levels.${filters.level}`) })} className={`${CHIP} ${CHIP_ON}`} data-testid="review-filter-level">
            {t(`levels.${filters.level}`)} <span aria-hidden="true" className="text-app-text-tertiary">×</span>
          </a>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <details open={more} className="group">
          <summary className="tap-area cursor-pointer list-none text-app-text-secondary hover:text-app-text-primary">
            {t("more")}<span className="ms-1 inline-block transition-transform group-open:rotate-180">▾</span>
          </summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Select
              label={t("source")}
              name="source"
              value={filters.source ?? ""}
              options={[{ value: "", label: t("allSources") }, ...sources.map((s) => ({ value: s.value, label: t("optionCount", { label: sourceKindLabel(tk, s.value), count: s.count }) }))]}
              onChange={submit}
            />
            <Select
              label={t("sentBy")}
              name="by"
              value={filters.by ?? ""}
              options={[{ value: "", label: t("everyone") }, ...people.map((p) => ({ value: p.value, label: t("optionCount", { label: p.label, count: p.count }) }))]}
              onChange={submit}
            />
            <Select
              label={t("waiting")}
              name="age"
              value={filters.age !== null ? String(filters.age) : ""}
              options={[{ value: "", label: t("anyTime") }, ...AGE_OPTIONS.map((d) => ({ value: String(d), label: t("olderThan", { days: d }) }))]}
              onChange={submit}
            />
          </div>
        </details>
        {any && (
          <a href={reviewFiltersHref({ ...NO_REVIEW_FILTERS, everyone: filters.everyone })} className="tap-area text-app-text-accent hover:underline" data-testid="review-filters-clear">
            {t("clear")}
          </a>
        )}
      </div>
    </form>
  );
}

function Select({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: () => void;
}) {
  return (
    // max-w-full and overflow-hidden: in Safari a select's long options widen the box it sits in past
    // the select's own max width. A client with a long name made the whole knowledge tab 661px wide
    // on a phone (WebKit, 18.11.2026).
    <label className="flex max-w-full items-center gap-2 overflow-hidden rounded-full border border-app-border bg-white px-3 py-1.5 text-[12.5px]">
      <span className="shrink-0 text-app-text-tertiary">{label}</span>
      <select
        // Unset contributes nothing to the URL rather than `?source=`.
        name={value ? name : undefined}
        aria-label={label}
        value={value}
        onChange={(e) => {
          // Named before submit, so choosing a value from "all" is sent.
          e.currentTarget.name = e.currentTarget.value ? name : "";
          onChange();
        }}
        className="min-w-0 max-w-[200px] cursor-pointer truncate bg-transparent font-medium text-app-text-primary outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
