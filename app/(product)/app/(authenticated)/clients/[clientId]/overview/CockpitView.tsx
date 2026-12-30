"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ClientCockpit } from "@/lib/app-domain/client-cockpit";
import { timelineRows } from "@/lib/timeline-rows";

// The client cockpit (12.12.2026, Ariel): the client file as a map and a
// dashboard. The map shows how much is known and how sure it is; a click on
// a cluster, a number or an item opens the card that says where an item came
// from, what changed in it and what it sets in motion.

type Cluster = ClientCockpit["clusters"][number];
type Item = Cluster["items"][number];

const STATUS_STYLE: Record<Item["status"], string> = {
  CONFIRMED: "bg-app-success-soft text-app-success",
  UNCERTAIN: "bg-app-warning-soft text-app-warning",
  MISSING: "bg-app-error-soft text-app-error",
  QUESTION: "bg-app-info-soft text-app-info",
};
const SOURCE_COLORS = { MEETING: "#1B2A3D", WHATSAPP: "#1F7A4D", EMAIL: "#2F5D8A", PERSON: "#7A5F38", DOCUMENT: "#B08D57", TASK: "#8E8678" } as const;
const TRANSITION_STYLE: Record<string, string> = {
  WITH_ANKORA: "bg-app-success-soft text-app-success",
  IN_HANDOVER: "bg-app-warning-soft text-app-warning",
  WITH_CLIENT: "bg-app-neutral-soft text-app-text-secondary",
  NOT_PLANNED: "bg-app-neutral-soft text-app-text-tertiary",
};

/// The height of one row of labels on the 90-day line, in pixels.
const LABEL_ROW_PX = 26;

type KpiKey = "items" | "sources" | "timestamped" | "processes" | "runsAhead" | "history";
/// Where each top number can be seen in full.
const KPI_HREF: Record<KpiKey, (clientId: string) => string> = {
  items: (id) => `/app/clients/${id}/client-file`,
  sources: (id) => `/app/clients/${id}/client-file`,
  timestamped: (id) => `/app/clients/${id}/client-file`,
  processes: (id) => `/app/clients/${id}/handover`,
  runsAhead: () => "#cockpit-timeline",
  history: (id) => `/app/clients/${id}/client-file`,
};

function Card({ children, className = "", id }: { children: React.ReactNode; className?: string; id?: string }) {
  return <section id={id} className={`rounded-2xl border border-app-border bg-app-surface-card p-5 ${className}`}>{children}</section>;
}

export function CockpitView({ data, clientId }: { data: ClientCockpit; clientId: string }) {
  const t = useTranslations("clients.cockpit");
  const locale = useLocale();
  const day = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString(locale, { day: "numeric", month: "numeric" }) : "");
  const firstWithItems = data.clusters.find((c) => c.key === "rules" && c.items.length) ?? data.clusters.find((c) => c.items.length) ?? data.clusters[0];
  const [clusterKey, setClusterKey] = useState(firstWithItems.key);
  const [open, setOpen] = useState<Item | null>(null);
  // A top number's card: what it counts and where to see it (12.12.2026).
  const [kpi, setKpi] = useState<KpiKey | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const cluster = data.clusters.find((c) => c.key === clusterKey)!;

  useEffect(() => {
    if (!open && !kpi) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(null);
      setKpi(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, kpi]);

  const c = data.counts;
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
  const kindsTotal = Object.values(data.sources.kinds).reduce((a, b) => a + b, 0);
  const maxFortnight = Math.max(1, ...data.sources.byFortnight.map((b) => b.count));
  const runsAhead = data.timeline.filter((x) => x.lane === "run").length;
  // Everyone's tasks on this client, as the list: the counts here are not
  // only the reader's own (the tasks screen's "שלי" is on by default).
  const tasksHref = (extra?: string) => `/app/tasks?clientId=${clientId}&mine=0&view=list${extra ? `&${extra}` : ""}`;

  // Map geometry: clusters on a ring, a dot per few items around each, in
  // the ratio of confirmed to uncertain.
  const W = 600, H = 560, cx = W / 2, cy = H / 2, R = 180;
  const nodes = data.clusters.map((cl, i) => {
    const a = (i / data.clusters.length) * Math.PI * 2 - Math.PI / 2;
    const k = cl.count ? Math.min(18, Math.round(cl.count / 4) + 2) : 0;
    const ku = cl.count ? Math.round((k * cl.uncertain) / cl.count) : 0;
    const dots = Array.from({ length: k }, (_, j) => {
      const b = a + (j - (k - 1) / 2) * (0.5 / Math.max(k, 6));
      const r2 = R + 56 + (j % 3) * 13;
      return { x: cx + r2 * Math.cos(b), y: cy + r2 * Math.sin(b), uncertain: j < ku };
    });
    return { cl, a, x: cx + R * Math.cos(a), y: cy + R * Math.sin(a), dots };
  });

  return (
    <div className="space-y-5">
      {/* Numbers */}
      <section aria-label={t("numbers")} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {(
          [
            { key: "items", n: c.total },
            { key: "sources", n: data.sources.total },
            { key: "timestamped", n: c.timestamped },
            { key: "processes", n: data.processes.length },
            { key: "runsAhead", n: runsAhead },
            { key: "history", n: c.withHistory },
          ] as const
        ).map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setKpi(k.key)}
            className="tap-area rounded-2xl border border-app-border bg-app-surface-card p-4 text-start hover:border-app-accent"
          >
            <div className="text-3xl font-extrabold text-app-text-primary">{k.n}</div>
            <div className="text-xs text-app-text-secondary">{t(`kpi.${k.key}`)}</div>
          </button>
        ))}
      </section>

      {/* Map */}
      <section aria-label={t("map.title")} className="flex flex-wrap gap-4 rounded-2xl bg-[#0B1B33] p-4 text-[#F8F4EC]">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-2 overflow-x-auto">
          <h2 className="text-base font-bold">{t("map.title")}</h2>
          <p className="text-sm text-[#C3CEDA]">{t("map.lead")}</p>
          <div dir="ltr" className="relative mx-auto flex-none" style={{ width: W, height: H }}>
            {nodes.map(({ cl, a }) => (
              <div
                key={`l-${cl.key}`}
                aria-hidden="true"
                className="absolute h-px origin-left"
                style={{ left: cx, top: cy, width: R, transform: `rotate(${(a * 180) / Math.PI}deg)`, background: cl.key === clusterKey ? "#C7AC7E" : "rgba(124,142,163,.35)" }}
              />
            ))}
            {nodes.flatMap(({ cl, dots }) =>
              dots.map((d, j) => (
                <span
                  key={`d-${cl.key}-${j}`}
                  aria-hidden="true"
                  className="absolute h-[7px] w-[7px] rounded-full"
                  style={{ left: d.x - 3.5, top: d.y - 3.5, background: d.uncertain ? "#E39A55" : "#C7AC7E", opacity: cl.key === clusterKey ? 1 : 0.6 }}
                />
              ))
            )}
            <div
              dir="auto"
              className="absolute flex h-36 w-36 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full bg-[#F8F4EC] text-[#0B1B33] shadow-[0_0_0_10px_rgba(176,141,87,.18),0_0_0_22px_rgba(176,141,87,.07)]"
              style={{ left: cx, top: cy }}
            >
              <span className="text-4xl font-extrabold leading-none">{c.total}</span>
              <span className="text-xs font-medium">{t("map.hub")}</span>
            </div>
            {nodes.map(({ cl, x, y }) => (
              <button
                key={cl.key}
                type="button"
                onClick={() => setClusterKey(cl.key)}
                aria-pressed={cl.key === clusterKey}
                className={`absolute flex h-[92px] w-[92px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-2 text-center transition-colors ${
                  cl.key === clusterKey ? "border-[#C7AC7E] bg-[#7A5F38]" : "border-[rgba(248,244,236,.22)] bg-[#12294A] hover:border-[#C7AC7E]"
                }`}
                style={{ left: x, top: y }}
              >
                <span className="text-2xl font-extrabold leading-none">{cl.count}</span>
                <span dir="auto" className="px-1.5 text-[11px] font-medium leading-tight">
                  {t(`clusters.${cl.key}`)}
                </span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-4 text-xs text-[#C3CEDA]">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#C7AC7E]" />{t("legend.confirmed", { n: c.confirmed })}</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#E39A55]" />{t("legend.uncertain", { n: c.uncertain })}</span>
            <span>{t("legend.questions", { n: c.questions })}</span>
          </div>
        </div>

        <div className="flex flex-[1_1_320px] flex-col gap-3 rounded-xl bg-[#F8F4EC] p-4 text-app-text-primary lg:max-w-[400px]">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-base font-bold">{t(`clusters.${cluster.key}`)}</h3>
            <span className="text-xs text-app-text-secondary">{t("map.clusterCount", { n: cluster.count, u: cluster.uncertain })}</span>
          </div>
          {cluster.items.length === 0 ? (
            <p className="text-sm text-app-text-secondary">{t("map.empty")}</p>
          ) : (
            <ul className="space-y-2">
              {cluster.items.map((i, idx) => (
                <li key={i.id ?? idx}>
                  <button type="button" onClick={() => setOpen(i)} className="tap-area w-full rounded-xl border border-app-border bg-app-surface-card px-3 py-2.5 text-start text-sm hover:border-app-accent">
                    <span dir="auto" className="line-clamp-2">{i.text}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                      {i.sources.slice(0, 3).map((s) => (
                        <span key={s.code + (s.at ?? "")} dir="ltr" className="rounded bg-app-accent-soft px-1.5 font-jbmono text-[11px] text-app-text-accent">
                          {s.code}{s.at ? ` ${s.at}` : ""}
                        </span>
                      ))}
                      {i.history.length > 0 && <span className="text-[11px] text-app-text-accent">{t("card.hasHistory")}</span>}
                      {i.status !== "CONFIRMED" && <span className={`rounded-full px-2 text-[11px] font-bold ${STATUS_STYLE[i.status]}`}>{t(`status.${i.status}`)}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {cluster.count > cluster.items.length && (
            <Link href={`/app/clients/${clientId}/client-file`} className="text-sm text-app-text-accent hover:underline">
              {t("map.more", { n: cluster.count - cluster.items.length })}
            </Link>
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Where it came from */}
        <Card className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-bold">{t("sources.title")}</h2>
            <span className="text-xs text-app-text-secondary">{t("sources.total", { n: data.sources.total })}</span>
          </div>
          {kindsTotal > 0 && (
            <div className="flex h-8 overflow-hidden rounded-lg text-[11px] font-bold text-white" role="img" aria-label={t("sources.title")}>
              {(Object.keys(data.sources.kinds) as (keyof typeof SOURCE_COLORS)[])
                .filter((k) => data.sources.kinds[k] > 0)
                .map((k) => (
                  <div key={k} className="flex items-center justify-center overflow-hidden whitespace-nowrap px-1" style={{ width: `${pct(data.sources.kinds[k], kindsTotal)}%`, background: SOURCE_COLORS[k] }} title={`${t(`sourceKinds.${k}`)} ${data.sources.kinds[k]}`}>
                    {pct(data.sources.kinds[k], kindsTotal) >= 9 ? `${t(`sourceKinds.${k}`)} ${data.sources.kinds[k]}` : ""}
                  </div>
                ))}
            </div>
          )}
          <ul className="space-y-1 text-xs text-app-text-secondary">
            {data.topSources.slice(0, 5).map((s) => (
              <li key={s.code}>
                <details className="group">
                  <summary className="tap-area flex cursor-pointer justify-between gap-2 rounded hover:text-app-text-primary">
                    <span dir="auto">
                      <span dir="ltr" className="font-jbmono text-app-text-accent">{s.code}</span> {s.title}
                    </span>
                    <span className="whitespace-nowrap underline-offset-2 group-hover:underline">{t("sources.cited", { n: s.citations })}</span>
                  </summary>
                  <ul className="my-1.5 space-y-1 border-s-2 border-app-accent-soft ps-3 text-app-text-primary">
                    {s.items.map((i, idx) => (
                      <li key={idx} dir="auto">
                        {i.text}
                        {i.status !== "CONFIRMED" && <span className={`ms-1.5 rounded-full px-1.5 text-[11px] font-bold ${STATUS_STYLE[i.status]}`}>{t(`status.${i.status}`)}</span>}
                      </li>
                    ))}
                    {s.citations > s.items.length && <li className="text-app-text-secondary">{t("sources.more", { n: s.citations - s.items.length })}</li>}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
          <h3 className="pt-1 text-sm font-bold">{t("health.title")}</h3>
          {[
            { label: t("status.CONFIRMED"), n: c.confirmed, color: "bg-app-success", href: `/app/clients/${clientId}/client-file` },
            // Where uncertain items are decided (ControlLine), and where the questions are.
            { label: t("status.UNCERTAIN"), n: c.uncertain, color: "bg-app-warning", href: `/app/approvals?clientId=${clientId}` },
            { label: t("status.QUESTION"), n: c.questions, color: "bg-app-info", href: `/app/clients/${clientId}?tab=file#client-questions` },
          ].map((m) => (
            <Link key={m.label} href={m.href} className="tap-area grid grid-cols-[110px_1fr_40px] items-center gap-2 rounded text-sm hover:bg-app-surface-sunken">
              <span className="underline-offset-2 hover:underline">{m.label}</span>
              <div className="h-2.5 rounded-full bg-app-neutral-soft"><div className={`h-2.5 rounded-full ${m.color}`} style={{ width: `${pct(m.n, c.total)}%` }} /></div>
              <span className="text-end">{m.n}</span>
            </Link>
          ))}
        </Card>

        {/* Learning */}
        <Card className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-bold">{t("learning.title")}</h2>
            <span className="text-xs text-app-text-secondary">{t("learning.unit")}</span>
          </div>
          <div className="flex h-40 items-end gap-1.5 border-b border-app-border pt-5" role="img" aria-label={t("learning.aria", { list: data.sources.byFortnight.map((b) => b.count).join(", ") })}>
            {data.sources.byFortnight.map((b, i) => (
              <div
                key={i}
                title={t("learning.range", { from: day(b.start), to: day(new Date(b.start.getTime() + 13 * 86_400_000)), n: b.count })}
                className="relative flex-1 rounded-t bg-app-accent"
                style={{ height: `${Math.max(2, (b.count / maxFortnight) * 100)}%` }}
              >
                <span className="absolute -top-4 inset-x-0 text-center text-[11px] text-app-text-secondary">{b.count}</span>
              </div>
            ))}
          </div>
          {/* The day each fortnight starts, under its bar (12.12.2026, Ariel). */}
          {/* On a phone twelve dates do not fit: every other one is hidden and keeps its place. w-0 keeps the dates from widening the card (min-w-0 does not, qa phone 13.12.2026). */}
          <div className="flex gap-1.5 overflow-hidden text-[11px] text-app-text-tertiary" data-testid="learning-dates">
            {data.sources.byFortnight.map((b, i) => (
              <span key={i} className={`w-0 flex-1 whitespace-nowrap text-center${i % 2 ? " max-sm:invisible" : ""}`}>
                {day(b.start)}
              </span>
            ))}
          </div>
          {data.sources.undated > 0 && <p className="text-xs text-app-text-secondary">{t("learning.undated", { n: data.sources.undated })}</p>}
        </Card>
      </div>

      {/* Next 90 days */}
      <Card className="scroll-mt-4 space-y-3 overflow-x-auto" id="cockpit-timeline">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-bold">{t("timeline.title")}</h2>
          <span className="text-xs text-app-text-secondary">{t("timeline.note")}</span>
        </div>
        <div className="min-w-[760px] space-y-1.5">
          {(["date", "run", "holiday"] as const).map((lane) => {
            const inLane = data.timeline.filter((x) => x.lane === lane);
            // Labels that would cover each other go to rows of their own.
            const { rowOf, rows } = timelineRows(lane === "run" ? [] : inLane.map((x) => ({ id: x.id, offset: x.offset, text: `${x.title} ${day(x.at)}` })));
            return (
              <div key={lane} className="grid grid-cols-[110px_1fr] items-center">
                <span className="text-sm font-medium">{t(`timeline.lanes.${lane}`)}</span>
                <div className="relative rounded-lg bg-app-surface-sunken" style={{ height: 44 + (rows - 1) * LABEL_ROW_PX }}>
                  <div className="absolute inset-y-0 start-0 w-0.5 bg-app-error" aria-hidden="true" />
                  {inLane.map((x) =>
                    lane === "run" ? (
                      <Link
                        key={x.id}
                        href={x.processId ? `/app/clients/${clientId}/processes/${x.processId}` : `/app/important-dates/${x.id}`}
                        title={`${x.title} ${day(x.at)}`}
                        aria-label={`${x.title} ${day(x.at)}`}
                        className="absolute top-1.5 flex h-8 w-3 items-center justify-center"
                        style={{ insetInlineStart: `${x.offset * 100}%` }}
                      >
                        <span className="h-5 w-1 rounded bg-app-info" />
                      </Link>
                    ) : (
                      // The direction is the title's alone: on the link itself
                      // it also decided which side the label is placed from.
                      // Only the title is cut short, never the date.
                      <Link
                        key={x.id}
                        href={`/app/important-dates/${x.id}`}
                        title={`${x.title} ${day(x.at)}`}
                        className={`absolute flex max-w-[11rem] gap-1 rounded-md px-2 py-0.5 text-[11px] text-white hover:underline ${lane === "holiday" ? "bg-app-text-tertiary" : "bg-app-text-primary"}`}
                        style={{ insetInlineStart: `${x.offset * 100}%`, top: 10 + (rowOf.get(x.id) ?? 0) * LABEL_ROW_PX }}
                      >
                        <span dir="auto" className="min-w-0 truncate">{x.title}</span>{" "}
                        <span className="shrink-0">{day(x.at)}</span>
                      </Link>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Processes */}
      {data.processes.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-base font-bold">{t("processes.title", { n: data.processes.length })}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-app-border text-xs text-app-text-secondary">
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t("processes.process")}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t("processes.rhythm")}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t("processes.where")}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t("processes.version")}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t("processes.next")}</th>
                </tr>
              </thead>
              <tbody>
                {data.processes.map((p) => (
                  <tr key={p.id} className="border-b border-app-border last:border-0">
                    <th scope="row" className="px-3 py-2.5 text-start font-medium">
                      <Link href={`/app/clients/${clientId}/processes/${p.id}`} className="hover:underline" dir="auto">{p.code} {p.title}</Link>
                    </th>
                    <td className="px-3 py-2.5 text-app-text-secondary" dir="auto">{p.trigger ?? ""}</td>
                    <td className="px-3 py-2.5"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${TRANSITION_STYLE[p.transition] ?? ""}`}>{t(`transition.${p.transition}`)}</span></td>
                    <td className="px-3 py-2.5">{p.approvedVersion ? t("processes.approved", { v: p.approvedVersion }) : <span className="text-app-warning">{t("processes.noApproved")}</span>}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{p.next ? day(p.next) : ""}{p.openRuns ? ` · ${t("processes.openRuns", { n: p.openRuns })}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Guards */}
      <Card className="space-y-3">
        <h2 className="text-base font-bold">{t("guards.title")}</h2>
        {data.guards.aiExcluded && <p className="rounded-lg bg-app-info-soft px-3 py-2 text-sm text-app-info">{t("guards.aiExcluded")}</p>}
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {(["sensitive", "doNotDisclose", "restricted", "clientVisible"] as const).map((g) => (
            <li key={g} className="rounded-xl bg-app-surface-sunken p-3">
              <div className="text-2xl font-extrabold">{data.guards[g]}</div>
              <div className="text-sm font-medium">{t(`guards.${g}.label`)}</div>
              <div className="text-xs text-app-text-secondary">{t(`guards.${g}.note`)}</div>
            </li>
          ))}
        </ul>
      </Card>

      {/* Tasks */}
      <Card className="space-y-3">
        <h2 className="text-base font-bold">
          <Link href={tasksHref()} className="hover:underline">{t("tasks.title", { n: data.tasks.open })}</Link>
        </h2>
        {(["OURS", "CLIENT", "THIRD_PARTY", "APPROVAL"] as const).map((k) => (
          <Link key={k} href={tasksHref(k === "APPROVAL" ? "status=PENDING_APPROVAL" : `waiting=${k}`)} className="tap-area grid grid-cols-[150px_1fr_40px] items-center gap-2 rounded text-sm hover:bg-app-surface-sunken">
            <span className="underline-offset-2 hover:underline">{t(`tasks.${k}`)}</span>
            <div className="h-3 rounded bg-app-neutral-soft"><div className="h-3 rounded bg-app-text-primary" style={{ width: `${pct(data.tasks.buckets[k], data.tasks.open)}%` }} /></div>
            <span className="text-end">{data.tasks.buckets[k]}</span>
          </Link>
        ))}
        <p className="text-xs text-app-text-secondary">
          {data.tasks.overdue > 0 ? (
            <Link href={tasksHref("due=overdue")} className="text-app-text-accent hover:underline">{t("tasks.overdue", { n: data.tasks.overdue })}</Link>
          ) : (
            t("tasks.overdue", { n: 0 })
          )}
          {" · "}
          {t("tasks.line", { runs: data.tasks.runs, visible: data.tasks.clientVisible })}
        </p>
        {data.tasks.supervision.length > 0 && (
          <p className="text-xs text-app-text-secondary">
            {t("tasks.supervision", { list: data.tasks.supervision.map((s) => `${s.name} ${s.n}`).join(", ") })}
          </p>
        )}
      </Card>

      {/* A top number's card */}
      {kpi && (
        <>
          <div className="fixed inset-0 z-40 bg-[rgba(11,27,51,.35)]" onClick={() => setKpi(null)} aria-hidden="true" />
          <aside role="dialog" aria-modal="true" aria-label={t(`kpi.${kpi}`)} className="fixed inset-y-0 end-0 z-50 flex w-full max-w-[460px] flex-col gap-4 overflow-y-auto bg-app-surface-page p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-app-text-accent">{t("numbers")}</span>
              <button ref={closeRef} type="button" onClick={() => setKpi(null)} aria-label={t("card.close")} className="tap-area flex h-10 w-10 items-center justify-center rounded-lg border border-app-border bg-app-surface-card">
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
              </button>
            </div>
            <h2 className="text-lg font-bold">{t(`kpi.${kpi}`)}</h2>
            <p className="text-sm leading-relaxed text-app-text-secondary">{t(`kpiInfo.${kpi}`)}</p>
            <Link href={KPI_HREF[kpi](clientId)} onClick={() => setKpi(null)} className="text-sm text-app-text-accent hover:underline">
              {t(`kpiLink.${kpi}`)}
            </Link>
          </aside>
        </>
      )}

      {/* The item card */}
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-[rgba(11,27,51,.35)]" onClick={() => setOpen(null)} aria-hidden="true" />
          <aside role="dialog" aria-modal="true" aria-label={t("card.aria")} className="fixed inset-y-0 end-0 z-50 flex w-full max-w-[460px] flex-col gap-4 overflow-y-auto bg-app-surface-page p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-app-text-accent">{t(`clusters.${cluster.key}`)}</span>
              <button ref={closeRef} type="button" onClick={() => setOpen(null)} aria-label={t("card.close")} className="tap-area flex h-10 w-10 items-center justify-center rounded-lg border border-app-border bg-app-surface-card">
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
              </button>
            </div>
            <div className="flex items-start justify-between gap-3">
              <h2 dir="auto" className="text-lg font-bold leading-snug">{open.text}</h2>
              <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_STYLE[open.status]}`}>{t(`status.${open.status}`)}</span>
            </div>
            {open.toResolve && <p className="rounded-lg bg-app-warning-soft px-3 py-2 text-sm text-app-warning" dir="auto">{t("card.toResolve", { text: open.toResolve })}</p>}
            <div className="space-y-2 rounded-xl border border-app-border bg-app-surface-card p-3">
              <div className="text-xs font-bold text-app-text-secondary">{t("card.source")}</div>
              {open.sources.length === 0 ? (
                <p className="text-sm text-app-text-secondary">{t("card.noSource")}</p>
              ) : (
                open.sources.map((s) => (
                  <div key={s.code + (s.at ?? "")} className="flex flex-wrap items-baseline gap-2 text-sm">
                    <span dir="ltr" className="rounded bg-app-accent-soft px-2 font-jbmono text-xs text-app-text-accent">{s.code}{s.at ? ` ${s.at}` : ""}</span>
                    <span dir="auto">{s.title ?? ""}</span>
                    <span className="text-xs text-app-text-secondary" dir="auto">{s.details ?? ""}</span>
                  </div>
                ))
              )}
            </div>
            <div className="space-y-2">
              <div className="text-xs font-bold text-app-text-secondary">{t("card.history")}</div>
              {open.history.length === 0 ? (
                <p className="text-sm text-app-text-secondary">{t("card.noHistory")}</p>
              ) : (
                open.history.map((h, i) => <p key={i} dir="auto" className="text-sm leading-relaxed text-app-text-secondary">{h}</p>)
              )}
            </div>
            {(open.notes.length > 0 || open.checkedIn.length > 0 || open.process) && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-app-text-secondary">{t("card.uses")}</div>
                {open.checkedIn.map((p) => <p key={p} className="rounded-lg bg-app-surface-sunken px-3 py-2 text-sm" dir="auto">{t("card.checkedIn", { process: p })}</p>)}
                {open.process && (
                  <p className="rounded-lg bg-app-surface-sunken px-3 py-2 text-sm">
                    {[open.process.approvedVersion ? t("processes.approved", { v: open.process.approvedVersion }) : t("processes.noApproved"), open.process.next ? t("card.nextRun", { date: day(open.process.next) }) : null, open.process.openRuns ? t("processes.openRuns", { n: open.process.openRuns }) : null].filter(Boolean).join(" · ")}
                  </p>
                )}
                {open.notes.map((n, i) => <p key={i} className="rounded-lg bg-app-surface-sunken px-3 py-2 text-sm" dir="auto">{n}</p>)}
              </div>
            )}
            {open.doNotDisclose && <p className="rounded-lg bg-app-info-soft px-3 py-2 text-sm text-app-info" dir="auto">{t("card.doNotDisclose", { text: open.doNotDisclose })}</p>}
          </aside>
        </>
      )}
    </div>
  );
}
