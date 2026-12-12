import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buildClientFile } from "@/lib/app-domain/client-file-view";
import { listClientSources } from "@/lib/app-domain/client-sources";
import { listProcesses } from "@/lib/app-domain/processes";
import { listImportantDates } from "@/lib/app-domain/important-dates";
import { cockpitKnowledge, sourceBucket, sourcesByFortnight, taskBucket, type SourceBucket, type TaskBucket } from "@/lib/client-cockpit";

// The client cockpit's data (12.12.2026, Ariel). Everything here is read
// through the functions the client screen already uses, with their access
// checks: buildClientFile first, so a reader who may not see the client is
// refused before anything else is read.

const HORIZON_DAYS = 90;

export async function buildClientCockpit(actor: User, clientId: string, now = new Date()) {
  const file = await buildClientFile(actor, clientId, { audience: "staff" });
  const horizon = new Date(now.getTime() + HORIZON_DAYS * 86_400_000);
  const [sources, processes, dates, tasks] = await Promise.all([
    listClientSources(actor, clientId),
    listProcesses(actor, clientId),
    listImportantDates(actor, { clientId, status: "ACTIVE" }),
    prisma.task.findMany({
      where: { clientId, deletedAt: null, parentId: null, status: { in: ["OPEN", "IN_PROGRESS", "PENDING_APPROVAL"] } },
      select: { status: true, blockedOn: true, dueDate: true, processId: true, clientVisible: true, supervisorId: true },
    }),
  ]);

  const knowledge = cockpitKnowledge(file);

  const sourceKinds: Record<SourceBucket, number> = { MEETING: 0, WHATSAPP: 0, EMAIL: 0, PERSON: 0, DOCUMENT: 0, TASK: 0 };
  for (const s of sources) sourceKinds[sourceBucket(s)]++;

  // What each rule is checked against: the processes that name it.
  const processesByRule = new Map<string, string[]>();
  for (const p of processes) for (const id of p.approvalPolicyIds) processesByRule.set(id, [...(processesByRule.get(id) ?? []), `${p.code} ${p.title}`]);
  const openRuns = new Map<string, number>();
  for (const t of tasks) if (t.processId) openRuns.set(t.processId, (openRuns.get(t.processId) ?? 0) + 1);

  const processRows = processes.map((p) => {
    const approved = p.versions.find((v) => v.status === "APPROVED");
    const next = p.dates
      .filter((d) => d.status === "ACTIVE" && d.nextOccurrenceAt && d.nextOccurrenceAt >= now)
      .map((d) => d.nextOccurrenceAt!)
      .sort((a, b) => a.getTime() - b.getTime())[0];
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

  const timeline = dates
    .filter((d) => d.nextOccurrenceAt && d.nextOccurrenceAt >= now && d.nextOccurrenceAt <= horizon)
    .map((d) => ({
      id: d.id,
      title: d.title,
      processId: d.processId,
      at: d.nextOccurrenceAt!,
      lane: d.processId ? ("run" as const) : d.source === "HOLIDAY" ? ("holiday" as const) : ("date" as const),
      offset: (d.nextOccurrenceAt!.getTime() - now.getTime()) / (HORIZON_DAYS * 86_400_000),
    }));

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
    },
    control: file.control ?? [],
  };
}

export type ClientCockpit = Awaited<ReturnType<typeof buildClientCockpit>>;
