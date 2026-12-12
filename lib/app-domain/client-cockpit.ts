import { Prisma, type User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buildClientFile } from "@/lib/app-domain/client-file-view";
import { listClientSources } from "@/lib/app-domain/client-sources";
import { listProcesses } from "@/lib/app-domain/processes";
import { listImportantDates } from "@/lib/app-domain/important-dates";
import { upcomingOfProcess } from "@/lib/app-domain/process-rhythm";
import { cockpitKnowledge, sourceBucket, sourcesByFortnight, taskBucket, type SourceBucket, type TaskBucket } from "@/lib/client-cockpit";

// The client cockpit's data (12.12.2026, Ariel). Everything here is read
// through the functions the client screen already uses, with their access
// checks: buildClientFile first, so a reader who may not see the client is
// refused before anything else is read.

const HORIZON_DAYS = 90;
/// Every kind of item in the file that carries the knowledge guards
/// (sensitivity, doNotDisclose, audience, clientVisible), and what keeps a
/// row out of the file besides deletion and a newer version.
const GUARDED_TABLES: [string, string][] = [
  ["client_contacts", `AND "endedAt" IS NULL`],
  ["client_organizations", ""],
  ["system_access", ""],
  ["client_facts", ""],
  ["client_entities", ""],
  ["request_types", ""],
  ["client_policies", `AND "retiredAt" IS NULL`],
  ["processes", `AND "status" <> 'RETIRED'`],
];

/// How the file is guarded, in counts only: no item's text is read.
export async function guardCounts(clientId: string) {
  const parts = GUARDED_TABLES.map(
    ([table, extra]) =>
      Prisma.sql`SELECT "sensitivity"::text AS sensitivity, "doNotDisclose" IS NOT NULL AS dnd, "audience"::text AS audience, "clientVisible" AS visible
        FROM ${Prisma.raw(`"${table}"`)} WHERE "clientId" = ${clientId} AND "deletedAt" IS NULL AND "supersededAt" IS NULL ${Prisma.raw(extra)}`
  );
  const [row] = await prisma.$queryRaw<{ sensitive: bigint; dnd: bigint; restricted: bigint; visible: bigint }[]>`
    SELECT count(*) FILTER (WHERE sensitivity = 'SENSITIVE') AS sensitive,
           count(*) FILTER (WHERE dnd) AS dnd,
           count(*) FILTER (WHERE audience <> 'ALL_STAFF') AS restricted,
           count(*) FILTER (WHERE visible) AS visible
    FROM (${Prisma.join(parts, " UNION ALL ")}) items`;
  return { sensitive: Number(row?.sensitive ?? 0), doNotDisclose: Number(row?.dnd ?? 0), restricted: Number(row?.restricted ?? 0), clientVisible: Number(row?.visible ?? 0) };
}

/// Enough for a business-daily process over the horizon.
const MAX_RUNS_PER_PROCESS = 100;

export async function buildClientCockpit(actor: User, clientId: string, now = new Date()) {
  const file = await buildClientFile(actor, clientId, { audience: "staff" });
  const horizon = new Date(now.getTime() + HORIZON_DAYS * 86_400_000);
  const [sources, processes, dates, tasks, guards, client] = await Promise.all([
    listClientSources(actor, clientId),
    listProcesses(actor, clientId),
    listImportantDates(actor, { clientId, status: "ACTIVE" }),
    prisma.task.findMany({
      where: { clientId, deletedAt: null, parentId: null, status: { in: ["OPEN", "IN_PROGRESS", "PENDING_APPROVAL"] } },
      select: { status: true, blockedOn: true, dueDate: true, processId: true, clientVisible: true, supervisorId: true },
    }),
    guardCounts(clientId),
    prisma.client.findUnique({ where: { id: clientId }, select: { aiExcluded: true } }),
  ]);

  // Who supervises the open tasks, most first.
  const bySupervisor = new Map<string, number>();
  for (const t of tasks) if (t.supervisorId) bySupervisor.set(t.supervisorId, (bySupervisor.get(t.supervisorId) ?? 0) + 1);
  const supervisorName = new Map(
    (await prisma.user.findMany({ where: { id: { in: [...bySupervisor.keys()] } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u.name ?? u.email])
  );
  const supervision = [...bySupervisor.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ name: supervisorName.get(id) ?? "", n }));

  const knowledge = cockpitKnowledge(file);

  const sourceKinds: Record<SourceBucket, number> = { MEETING: 0, WHATSAPP: 0, EMAIL: 0, PERSON: 0, DOCUMENT: 0, TASK: 0 };
  for (const s of sources) sourceKinds[sourceBucket(s)]++;

  // What each rule is checked against: the processes that name it.
  const processesByRule = new Map<string, string[]>();
  for (const p of processes) for (const id of p.approvalPolicyIds) processesByRule.set(id, [...(processesByRule.get(id) ?? []), `${p.code} ${p.title}`]);
  const openRuns = new Map<string, number>();
  for (const t of tasks) if (t.processId) openRuns.set(t.processId, (openRuns.get(t.processId) ?? 0) + 1);

  // Every run of an active process's rhythm, computed from its rule the
  // way the process page does (12.12.2026, Grantor). A schedule is one
  // recurring date, and its stored next occurrence is one run, and stale
  // until the nightly job moves it: P13, every business day, read as one
  // run in 90 days and P1 as none.
  const runsOf = new Map(
    await Promise.all(
      processes.map(async (p) => {
        const rows = p.status === "ACTIVE" ? await upcomingOfProcess(actor, p.id, MAX_RUNS_PER_PROCESS, now) : [];
        const at = rows.map((r) => new Date(`${r.date}T00:00:00Z`)).filter((d) => d <= horizon);
        return [p.id, at] as const;
      })
    )
  );

  const processRows = processes.map((p) => {
    const approved = p.versions.find((v) => v.status === "APPROVED");
    const next = runsOf.get(p.id)?.[0];
    return {
      id: p.id,
      code: p.code,
      title: p.title,
      kind: p.kind,
      status: p.status,
      transition: p.transitionStatus,
      trigger: p.triggerText ?? null,
      approvedVersion: approved?.version ?? null,
      next: next ?? null,
      openRuns: openRuns.get(p.id) ?? 0,
      lastRunAt: p.lastRunAt ?? null,
    };
  });

  const offsetOf = (at: Date) => Math.max(0, (at.getTime() - now.getTime()) / (HORIZON_DAYS * 86_400_000));
  const timeline = [
    // A process's own dates are its runs, below.
    ...dates
      .filter((d) => !d.processId && d.nextOccurrenceAt && d.nextOccurrenceAt >= now && d.nextOccurrenceAt <= horizon)
      .map((d) => ({
        id: d.id,
        title: d.title,
        processId: null as string | null,
        at: d.nextOccurrenceAt!,
        lane: d.source === "HOLIDAY" ? ("holiday" as const) : ("date" as const),
        offset: offsetOf(d.nextOccurrenceAt!),
      })),
    ...processes.flatMap((p) =>
      (runsOf.get(p.id) ?? []).map((at) => ({
        id: `${p.id}:${at.toISOString().slice(0, 10)}`,
        title: `${p.code} ${p.title}`,
        processId: p.id as string | null,
        at,
        lane: "run" as const,
        offset: offsetOf(at),
      }))
    ),
  ];

  const taskBuckets: Record<TaskBucket, number> = { OURS: 0, CLIENT: 0, THIRD_PARTY: 0, APPROVAL: 0 };
  for (const t of tasks) taskBuckets[taskBucket(t)]++;

  // A rule item says which processes check it; a process item says what is next.
  const procById = new Map(processRows.map((p) => [p.id, p]));
  const clusters = knowledge.clusters.map((c) => ({
    ...c,
    items: c.items.map((i) => ({
      ...i,
      checkedIn: c.key === "rules" && i.id ? (processesByRule.get(i.id) ?? []) : [],
      process: c.key === "processes" && i.id && procById.has(i.id) ? { next: procById.get(i.id)!.next, openRuns: procById.get(i.id)!.openRuns, approvedVersion: procById.get(i.id)!.approvedVersion } : null,
    })),
  }));

  return {
    clientName: file.clientName,
    generatedAt: now,
    counts: knowledge.counts,
    clusters,
    topSources: knowledge.topSources,
    sources: { total: sources.length, kinds: sourceKinds, byFortnight: sourcesByFortnight(sources, now), undated: sources.filter((s) => !s.occurredAt).length },
    processes: processRows,
    timeline,
    tasks: {
      open: tasks.length,
      buckets: taskBuckets,
      overdue: tasks.filter((t) => t.dueDate && t.dueDate < now).length,
      runs: tasks.filter((t) => t.processId).length,
      clientVisible: tasks.filter((t) => t.clientVisible).length,
      supervision,
    },
    guards: { ...guards, aiExcluded: client?.aiExcluded ?? false },
    control: file.control ?? [],
  };
}

export type ClientCockpit = Awaited<ReturnType<typeof buildClientCockpit>>;
