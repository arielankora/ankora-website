import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/app-auth/session";
import { canManageClients } from "@/lib/app-auth/permissions";
import { StatusBadge } from "@/components/app/StatusBadge";
import { extractionQuality, qualityWindow } from "@/lib/app-domain/extraction-quality";
import { AGE_BUCKETS, QUALITY_BAR, QUALITY_MIN_DECISIONS, QUALITY_NEAR, type CellStatus, type OutcomeCounts } from "@/lib/proposal-quality";
import { CONFIDENCE_LEVELS } from "@/lib/knowledge-proposals";
import { kindKeyLabel } from "../knowledge/labels";

// "איכות החילוץ" (12.12.2026): for managers, where the extraction is right
// as it comes and where it is not, per kind, action and review level, so a
// cell that could enter on its own is seen, and one that slips is too.
// The rules are in lib/proposal-quality.ts; the read is
// lib/app-domain/extraction-quality.ts. Tables and tiles, no charts, like
// "מדדי התיק".

export const metadata = { robots: { index: false, follow: false } };

const WINDOW_CHOICES = [7, 30, 60, 90, 180] as const;

const STATUS_TONE: Record<CellStatus, "green" | "amber" | "gray" | "red"> = { auto: "gray", passes: "green", near: "amber", below: "red", notEnough: "gray" };

const OUTCOME_KEYS: (keyof OutcomeCounts)[] = ["asIs", "edited", "rejected", "alreadyInFile", "alreadyDone", "toTask"];

type SearchParams = { days?: string; since?: string };

export default async function ExtractionQualityPage(props: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  if (!canManageClients(user.role)) notFound();
  const sp = await props.searchParams;
  const sinceParam = /^\d{4}-\d{2}-\d{2}$/.test(sp.since ?? "") ? sp.since! : null;
  const daysParam = Number(sp.days);
  const window = qualityWindow({ days: Number.isFinite(daysParam) ? daysParam : null, since: sinceParam ? new Date(`${sinceParam}T00:00:00Z`) : null });
  const report = await extractionQuality(user, window);
  const [t, tk, format] = await Promise.all([getTranslations("extractionQuality"), getTranslations("knowledge"), getFormatter()]);

  const pct = (v: number | null) => (v === null ? "·" : format.number(v, { style: "percent", maximumFractionDigits: 1 }));
  const share = (part: number, whole: number) => (whole ? pct(part / whole) : "·");
  const num = (v: number | null) => (v === null ? "·" : format.number(v, { maximumFractionDigits: 1 }));
  const day = (d: Date) => format.dateTime(d, { day: "numeric", month: "numeric", year: "numeric" });
  const level = (l: string) => t(`levels.${l as "HIGH" | "MEDIUM" | "LOW"}`);
  const th = "whitespace-nowrap px-2 py-2 text-start font-medium";
  const td = "px-2 py-2 font-jbmono text-[13px] text-app-text-primary";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-medium text-app-text-primary">{t("title")}</h1>
        <p className="mt-1 text-sm text-app-text-secondary">
          {t("intro", { n: String(QUALITY_MIN_DECISIONS), bar: pct(QUALITY_BAR), near: pct(QUALITY_NEAR) })}{" "}
          <Link href="/app/approvals?tab=knowledge" className="text-app-text-accent hover:underline">
            {t("toReview")}
          </Link>
        </p>
      </div>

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
          <div className="relative mt-3 overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm" data-testid="quality-cells">
              <thead>
                <tr className="border-b border-app-border text-xs text-app-text-secondary">
                  <th className={th}>{t("cells.kind")}</th>
                  <th className={th}>{t("cells.action")}</th>
                  <th className={th}>{t("cells.level")}</th>
                  <th className={th}>{t("cells.decided")}</th>
                  <th className={th}>{t("cells.asIs")}</th>
                  <th className={th}>{t("cells.lowerBound")}</th>
                  <th className={th}>{t("cells.status")}</th>
                  <th className={th}>{t("cells.tier")}</th>
                  <th className={th}>{t("cells.volume")}</th>
                  <th className={th}>{t("cells.pending")}</th>
                  <th className={th}>{t("cells.inBulk")}</th>
                  <th className={th}>{t("cells.autoApplied")}</th>
                  <th className={th}>{t("cells.autoErrorRate")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {report.cells.map((c) => (
                  <tr key={c.key} data-cell={c.key}>
                    <td className="px-2 py-2 text-app-text-primary">{kindKeyLabel(tk, c.kind)}</td>
                    <td className="px-2 py-2 text-app-text-secondary">{t(`actions.${c.action}`)}</td>
                    <td className="px-2 py-2 text-app-text-secondary">{level(c.level)}</td>
                    <td className={td}>{c.decided}</td>
                    <td className={td}>{pct(c.share)}</td>
                    <td className={td}>{pct(c.lowerBound)}</td>
                    <td className="px-2 py-2">
                      <StatusBadge label={t(`statuses.${c.status}`)} tone={STATUS_TONE[c.status]} />
                    </td>
                    <td className="px-2 py-2 text-app-text-secondary">{t(`tiers.${c.tier}`)}</td>
                    <td className={td}>{c.volume}</td>
                    <td className={td}>{c.pending}</td>
                    <td className={td}>{c.inBulk}</td>
                    <td className={td}>{c.autoApplied}</td>
                    <td className={`${td} ${c.autoErrorRate !== null && c.autoErrorRate > 0 ? "text-app-warning" : ""}`}>{pct(c.autoErrorRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
  );
}
