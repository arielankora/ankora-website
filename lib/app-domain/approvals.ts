import "server-only";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { approvesProceduresOf, procedureApprovalBlockerCode, PROCEDURE_APPROVAL_BLOCKER_MESSAGES } from "@/lib/procedure-approval";
import { can, canManageClients } from "@/lib/app-auth/permissions";
import { listAccessibleClients } from "@/lib/app-domain/clients";
import { countPendingProposals } from "@/lib/app-domain/knowledge-proposals";
import { countAutoReview } from "@/lib/app-domain/auto-apply";
import { sentForApprovalAt } from "@/lib/app-domain/task-approval-times";
import { OPEN_STATUSES } from "@/lib/app-domain/tasks";
import { APPROVAL_DATE_FORMATS, approvalsHref, onlyMine, tabCounts, type ApprovalItem, type ApprovalText } from "@/lib/approvals";
import { internalClientIds } from "@/lib/app-domain/internal-client";
import { loweredBySource } from "@/lib/app-domain/source-confirmation";
import { SECONDARY_ONLY_TO_RESOLVE } from "@/lib/knowledge-sources";
import { processDecisions } from "@/lib/app-domain/process-next-steps";
import { nextSteps, type NextStepKind } from "@/lib/next-steps";
import { processChecks, ruleContext } from "@/lib/app-domain/processes";
import { readSteps } from "@/lib/process-rules";
import { canSeeKnowledgeItem } from "@/lib/knowledge";
import { additionPreview, planPreview, procedurePreview, rulePreview } from "@/lib/approvals-preview";
import { diffBlocks } from "@/lib/agents/diff";
import { parseBlocks } from "@/lib/agents/model";
import { clientAdditionProblems } from "@/lib/app-domain/agent-client-additions";
import { knowledgeMineRule } from "@/lib/app-domain/knowledge-mine";

// What is waiting on one person's approval, read from the state each thing
// is in now (lib/approvals.ts says why this screen exists). Each kind is
// scoped the way its own screen already decides who may approve it, so a
// row never offers a button the server would refuse:
//
//   tasks       the task's supervisor (assertApprovable).
//   exceptions  the client's rule approvers, or whoever may approve
//               exceptions when the client names none (canApproveForClient).
//   rules       a manager, or the client's account manager (approveClientPolicy).
//   procedures  a manager, or the client's account manager (approveProcessVersion).
//   knowledge   anyone on the client (the review screen, as it was).
//   plans       the task's assignee and supervisor (approveTaskPlan writes
//               for anyone on the task; these are the two it is waiting on).
//   summaries   a manager, or the client's account manager.
//   guide       a manager (approveGuide).
//   agent       a manager (approveVersion in lib/app-domain/agents).

type Scope = {
  user: User;
  manager: boolean;
  clients: { id: string; name: string; accountManagerId: string | null; ruleApproverIds: string[]; isInternal: boolean; procedureApprovalSeparation: boolean }[];
  internal: Set<string>;
};

async function scopeOf(user: User): Promise<Scope> {
  const clients = can(user.role, "time_entry.create_self") ? await listAccessibleClients(user) : [];
  return { user, manager: canManageClients(user.role), clients, internal: await internalClientIds(clients) };
}

function clip(text: string, max = 160): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

const itemHref = (clientId: string, id: string) => `/app/clients/${clientId}?tab=file#item-${id}`;
/// 13.11.2026 (stage 2): a process and its procedure open the process's page.
const processHref = (clientId: string, id: string) => `/app/clients/${clientId}/processes/${id}`;

async function namesOf(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((u) => [u.id, u.name]));
}

// The Hebrew fields are what Claude reads (list_approvals), so they keep
// formatting in Hebrew; the screen formats the same dates in the reader's
// language from `screen` (ADR 0006).
const day = (d: Date) => new Intl.DateTimeFormat("he-IL", APPROVAL_DATE_FORMATS.day).format(d);
// Israel, not UTC: a summary's periodStart is local midnight on the 1st,
// which in UTC is still the last day of the month before (1.11.2026).
const month = (d: Date) => new Intl.DateTimeFormat("he-IL", APPROVAL_DATE_FORMATS.month).format(d);

/// A key under approvals.items, for `screen`.
const k = (key: ApprovalText["key"], values?: ApprovalText["values"]): ApprovalText => (values ? { key, values } : { key });

async function tasks(s: Scope): Promise<ApprovalItem[]> {
  const ids = s.clients.map((c) => c.id);
  if (ids.length === 0) return [];
  const rows = await prisma.task.findMany({
    where: { supervisorId: s.user.id, status: "PENDING_APPROVAL", deletedAt: null, clientId: { in: ids } },
    select: {
      id: true,
      title: true,
      parentId: true,
      updatedAt: true,
      dueDate: true,
      client: { select: { id: true, name: true } },
      parent: { select: { title: true } },
      assignedTo: { select: { name: true } },
    },
  });
  const sent = await sentForApprovalAt(rows.map((t) => t.id));
  return rows.map((t) => ({
    kind: "task",
    id: t.id,
    clientId: t.client.id,
    clientName: t.client.name,
    title: t.title,
    detail: t.parent ? `שלב במשימה: ${t.parent.title}` : null,
    since: sent.get(t.id) ?? t.updatedAt,
    by: t.assignedTo?.name ?? null,
    href: `/app/tasks/${t.parentId ?? t.id}`,
    actions: { approve: "אישור וסגירה", reject: { label: "החזרה לביצוע", note: false } },
    recommend: { text: "לבדוק את התוצאה, לאשר ולסגור", why: "העבודה הושלמה ונשלחה לחתימה. המשימה לא נסגרת בלי האישור." },
    screen: {
      detail: t.parent ? k("task.detail", { title: t.parent.title }) : undefined,
      approve: k("task.approve"),
      reject: k("task.reject"),
      recommend: { text: k("task.recommend"), why: k("task.why") },
    },
    deadline: t.dueDate,
  }));
}

async function exceptions(s: Scope): Promise<ApprovalItem[]> {
  // canApproveForClient, for every client at once.
  const mine = s.clients.filter((c) => (c.ruleApproverIds.length > 0 ? c.ruleApproverIds.includes(s.user.id) : s.user.canApproveExceptions));
  if (mine.length === 0) return [];
  const rows = await prisma.policyException.findMany({
    where: { status: "REQUESTED", clientId: { in: mine.map((c) => c.id) } },
    include: { policy: { select: { id: true, title: true } }, client: { select: { name: true } } },
  });
  const names = await namesOf(rows.map((r) => r.requestedById));
  return rows.map((e) => ({
    kind: "exception",
    id: e.id,
    clientId: e.clientId,
    clientName: e.client.name,
    title: e.what,
    detail: `חריגה מהכלל "${e.policy.title}" עד ${day(e.validUntil)}. למה: ${e.reason}`,
    since: e.createdAt,
    by: names.get(e.requestedById) ?? null,
    href: itemHref(e.clientId, e.policy.id),
    actions: { approve: "אישור החריגה", reject: { label: "דחייה", note: true } },
    recommend: { text: "לאשר אם הסיבה מספיקה", why: `החריגה מוגבלת עד ${day(e.validUntil)}, ואחר כך חוזרים לכלל.` },
    screen: {
      detail: k("exception.detail", { rule: e.policy.title, until: { date: e.validUntil, as: "day" }, reason: e.reason }),
      approve: k("exception.approve"),
      reject: k("exception.reject"),
      recommend: { text: k("exception.recommend"), why: k("exception.why", { until: { date: e.validUntil, as: "day" } }) },
    },
    deadline: e.validUntil,
  }));
}

async function rules(s: Scope): Promise<ApprovalItem[]> {
  // 31.10.2026: the account manager approves their client's rules too
  // (approveClientPolicy). The internal file stays a manager's.
  const approving = s.clients.filter((c) => approvesProceduresOf({ userId: s.user.id, isManager: s.manager, accountManagerId: c.accountManagerId }) && (s.manager || !s.internal.has(c.id)));
  if (approving.length === 0) return [];
  const rows = await prisma.clientPolicy.findMany({
    where: { status: "PROPOSED", deletedAt: null, clientId: { in: approving.map((c) => c.id) } },
    include: { client: { select: { name: true } } },
  });
  // 22.10.2026: a rule not yet confirmed is a question to the client
  // ("שאלות ללקוח"), not a decision. In Ankora's own file the client is
  // Ankora, so a rule uncertain only because Ankora wrote it is decided
  // here: confirmed and approved in one click (approveInternalRule).
  const ownFile = (p: (typeof rows)[number]) => s.internal.has(p.clientId) && p.knowledgeStatus === "UNCERTAIN" && p.toResolve === SECONDARY_ONLY_TO_RESOLVE;
  const decidable = rows.filter((p) => p.knowledgeStatus === "CONFIRMED" || ownFile(p));
  const names = await namesOf(decidable.map((r) => r.createdById));
  return decidable.map((p) => {
    const confirmed = p.knowledgeStatus === "CONFIRMED";
    const internal = !confirmed;
    return {
      kind: "rule",
      id: p.id,
      clientId: p.clientId,
      clientName: p.client.name,
      title: p.title,
      detail: clip(p.statement, 220),
      // The whole rule, when the line above cuts it or there is more.
      preview: p.statement.replace(/\s+/g, " ").trim().length > 220 || p.interimStatement || p.rationale ? rulePreview(p) : null,
      since: p.createdAt,
      by: names.get(p.createdById ?? "") ?? null,
      href: itemHref(p.clientId, p.id),
      blocked: null,
      actions: { approve: "אישור הכלל", reject: { label: "הסרה", note: false } },
      recommend: internal
        ? { text: "לאשר", why: "תיק פנימי: אנקורה היא הלקוח, ואין את מי לשאול. האישור מסמן את הכלל כמאומת ומפעיל אותו." }
        : { text: "לאשר", why: p.interimStatement ? "הלקוח אמר את זה במפורש. עד האישור חל כלל הביניים, ואחריו הכלל עצמו נבדק מול כל נוהל ומשימה." : "הלקוח אמר את זה במפורש. מאושר, הכלל נבדק מול כל נוהל ומשימה." },
      screen: {
        approve: k("rule.approve"),
        reject: k("rule.reject"),
        recommend: { text: k("rule.recommend"), why: k(internal ? "rule.whyInternal" : p.interimStatement ? "rule.whyInterim" : "rule.whyConfirmed") },
      },
    };
  });
}

async function procedures(s: Scope): Promise<ApprovalItem[]> {
  // 31.10.2026: a manager, for every client; the account manager, for
  // their own (lib/procedure-approval.ts).
  const approving = s.clients.filter((c) => approvesProceduresOf({ userId: s.user.id, isManager: s.manager, accountManagerId: c.accountManagerId }));
  if (approving.length === 0) return [];
  const drafts = await prisma.processVersion.findMany({
    where: { status: "DRAFT", process: { deletedAt: null, status: { not: "RETIRED" }, clientId: { in: approving.map((c) => c.id) } } },
    include: {
      process: { select: { id: true, code: true, title: true, clientId: true, entityId: true, externalPartyContactIds: true, client: { select: { name: true } } } },
    },
  });
  if (drafts.length === 0) return [];
  // Only the newest version is approved (approveProcessVersion).
  const latest = await prisma.processVersion.groupBy({
    by: ["processId"],
    where: { processId: { in: [...new Set(drafts.map((d) => d.processId))] } },
    _max: { version: true },
  });
  const newest = new Map(latest.map((l) => [l.processId, l._max.version]));
  const current = drafts.filter((d) => newest.get(d.processId) === d.version);
  const names = await namesOf(current.map((d) => d.createdById));
  // The lessons still open on each process: the approver says which went
  // into the version (approveProcessVersion, 19.11.2026).
  const lessonRows = await prisma.processLesson.findMany({
    where: { processId: { in: current.map((d) => d.processId) }, status: "OPEN" },
    orderBy: { createdAt: "asc" },
    select: { id: true, processId: true, body: true, version: true },
  });
  const lessonsOf = (processId: string) => lessonRows.filter((l) => l.processId === processId).map((l) => ({ id: l.id, body: l.body ?? "", version: l.version }));
  // The same checks approveProcessVersion runs, read once per client, so
  // the row says what holds it back instead of a button that fails.
  const clientIds = [...new Set(current.map((d) => d.process.clientId))];
  const viewer = { id: s.user.id, isManager: s.manager };
  const [contexts, systems] = await Promise.all([
    Promise.all(
      clientIds.map(async (id) => {
        const am = s.clients.find((c) => c.id === id)?.accountManagerId ?? null;
        return [id, await ruleContext(id, { canSee: (r) => canSeeKnowledgeItem(r, viewer, am) })] as const;
      })
    ).then((rows) => new Map(rows)),
    prisma.systemAccess
      .findMany({ where: { clientId: { in: clientIds }, deletedAt: null }, select: { id: true, systemName: true } })
      .then((rows) => Object.fromEntries(rows.map((r) => [r.id, r.systemName]))),
  ]);
  return current.map((d) => {
    const steps = readSteps(d.steps);
    const checks = processChecks({ steps, highlights: d.highlights, outputs: d.outputs }, d.process, contexts.get(d.process.clientId)!);
    const preview = procedurePreview({ steps, highlights: d.highlights, outputs: d.outputs }, systems, checks);
    const held = preview.problems.length > 0;
    // With the client's separation on, the author of the version sees it
    // waiting for someone else, not a button that fails.
    const separatedCode = procedureApprovalBlockerCode({
      userId: s.user.id,
      isManager: s.manager,
      accountManagerId: approving.find((c) => c.id === d.process.clientId)?.accountManagerId ?? null,
      separation: approving.find((c) => c.id === d.process.clientId)?.procedureApprovalSeparation ?? false,
      authorId: d.createdById,
    });
    const separated = separatedCode ? PROCEDURE_APPROVAL_BLOCKER_MESSAGES[separatedCode] : null;
    return {
      kind: "procedure",
      id: d.processId,
      version: d.version,
      clientId: d.process.clientId,
      clientName: d.process.client.name,
      title: `${d.process.code} ${d.process.title}`,
      detail: `${d.changeNote ? `גרסה ${d.version}: ${clip(d.changeNote)}` : `גרסה ${d.version} של הנוהל`} · ${steps.length === 1 ? "שלב אחד" : `${steps.length} שלבים`}`,
      since: d.createdAt,
      by: names.get(d.createdById ?? "") ?? null,
      href: processHref(d.process.clientId, d.processId),
      openLessons: lessonsOf(d.processId),
      preview,
      blocked: held ? "הנוהל לא עובר את הבדיקות. מתקנים אותו בתהליך, ואז מאשרים." : separated,
      failing: held ? preview.problems : undefined,
      procedureWords: { steps, systemName: systems, checks },
      actions: { approve: held || separated ? null : "אישור הנוהל", reject: null },
      recommend: held
        ? { text: "לתקן בתהליך, ואז לאשר", why: "נוהל שלא עומד בכללים של הלקוח לא מאושר." }
        : separated
          ? { text: "מישהו אחר מאשר", why: "הלקוח ביקש הפרדה בין מי שכותב נוהל לבין מי שמאשר אותו." }
          : { text: "לקרוא ולאשר", why: "עובר את כל הבדיקות מול הכללים של הלקוח. בלי נוהל מאושר התהליך לא פותח ריצות." },
      screen: {
        detail: k("procedure.detail", {
          version: d.changeNote ? k("procedure.versionNote", { version: String(d.version), note: clip(d.changeNote) }) : k("procedure.versionPlain", { version: String(d.version) }),
          steps: k("procedure.steps", { count: steps.length }),
        }),
        blocked: held ? k("procedure.blockedChecks") : separatedCode ? k(`procedure.blocker.${separatedCode}`) : undefined,
        approve: held || separated ? undefined : k("procedure.approve"),
        recommend: held
          ? { text: k("procedure.recommendFix"), why: k("procedure.whyFix") }
          : separated
            ? { text: k("procedure.recommendOther"), why: k("procedure.whyOther") }
            : { text: k("procedure.recommend"), why: k("procedure.why") },
      },
      // Waiting on this is waiting with the work: no run opens without it.
      blocking: !held,
    };
  });
}

async function knowledge(s: Scope): Promise<ApprovalItem[]> {
  if (s.clients.length === 0) return [];
  const am = new Map(s.clients.map((c) => [c.id, c.accountManagerId]));
  const batches = await prisma.knowledgeBatch.findMany({
    where: { clientId: { in: s.clients.map((c) => c.id) }, closedAt: null, awaitingAssignment: false, proposals: { some: { state: "PENDING" } } },
    select: {
      id: true,
      clientId: true,
      sourceId: true,
      note: true,
      createdById: true,
      createdAt: true,
      client: { select: { name: true } },
      _count: { select: { proposals: { where: { state: "PENDING" } } } },
    },
  });
  const sources = await prisma.clientSource.findMany({
    where: { id: { in: batches.map((b) => b.sourceId).filter((id): id is string => !!id) } },
    select: { id: true, title: true },
  });
  const sourceTitle = new Map(sources.map((x) => [x.id, x.title]));
  const [names, rule] = await Promise.all([namesOf(batches.map((b) => b.createdById)), knowledgeMineRule(s.user)]);
  return batches.map((b) => {
    const n = b._count.proposals;
    const from = b.sourceId ? sourceTitle.get(b.sourceId) : null;
    return {
      kind: "knowledge",
      id: b.id,
      clientId: b.clientId,
      clientName: b.client.name,
      title: `${n === 1 ? "הצעה אחת" : `${n} הצעות`} לתיק${from ? ` מ"${from}"` : ""}`,
      detail: b.note ? clip(b.note) : null,
      since: b.createdAt,
      by: names.get(b.createdById ?? "") ?? null,
      href: approvalsHref("knowledge", b.clientId),
      // Proposals are decided one by one, with their sources, on the
      // review screen itself: the row leads there.
      actions: { approve: null, reject: null },
      weight: n,
      recommend: { text: "לעבור על ההצעות", why: "כל הצעה נכנסת לתיק רק אחרי אישור, עם המקור שלה." },
      go: { label: "לעבור", href: approvalsHref("knowledge", b.clientId) },
      screen: {
        title: from ? k("knowledge.titleFrom", { count: n, source: from }) : k("knowledge.title", { count: n }),
        recommend: { text: k("knowledge.recommend"), why: k("knowledge.why") },
        go: k("knowledge.go"),
      },
      // Whose count and "היום" it is in (22.10.2026).
      // 27.12.2026: also whoever is assigned to the client, and a batch
      // the system account sent counts as sent by nobody (knowledge-mine).
      mine: rule.isMine({ clientId: b.clientId, createdById: b.createdById, accountManagerId: am.get(b.clientId) ?? null }),
    };
  });
}

async function plans(s: Scope): Promise<ApprovalItem[]> {
  if (s.clients.length === 0) return [];
  const drafts = await prisma.taskPlan.findMany({
    where: {
      status: "DRAFT",
      task: {
        deletedAt: null,
        parentId: null,
        status: { in: OPEN_STATUSES },
        clientId: { in: s.clients.map((c) => c.id) },
        OR: [{ assignedToId: s.user.id }, { supervisorId: s.user.id }],
      },
    },
    include: { task: { select: { id: true, title: true, clientId: true, dueDate: true, client: { select: { name: true } } } }, createdBy: { select: { name: true } } },
  });
  if (drafts.length === 0) return [];
  const latest = await prisma.taskPlan.groupBy({ by: ["taskId"], where: { taskId: { in: [...new Set(drafts.map((d) => d.taskId))] } }, _max: { version: true } });
  const newest = new Map(latest.map((l) => [l.taskId, l._max.version]));
  return drafts
    .filter((d) => newest.get(d.taskId) === d.version)
    .map((d) => ({
      kind: "plan",
      id: d.taskId,
      version: d.version,
      clientId: d.task.clientId,
      clientName: d.task.client.name,
      title: d.task.title,
      detail: `תוכנית, גרסה ${d.version}: ${clip(d.body)}`,
      preview: planPreview({ body: d.body, steps: d.steps }),
      since: d.createdAt,
      by: d.createdBy?.name ?? (d.origin === "APP" ? null : "Claude"),
      href: `/app/tasks/${d.taskId}`,
      actions: { approve: "אישור התוכנית", reject: null },
      recommend: { text: "לקרוא ולאשר", why: "מי שמבצע את המשימה מחכה לתוכנית מאושרת כדי להתחיל." },
      screen: {
        detail: k("plan.detail", { version: String(d.version), body: clip(d.body) }),
        approve: k("plan.approve"),
        recommend: { text: k("plan.recommend"), why: k("plan.why") },
      },
      deadline: d.task.dueDate,
    }));
}

async function summaries(s: Scope): Promise<ApprovalItem[]> {
  const ids = s.clients.filter((c) => s.manager || c.accountManagerId === s.user.id).map((c) => c.id);
  if (ids.length === 0) return [];
  const rows = await prisma.portalSummary.findMany({ where: { status: "DRAFT", clientId: { in: ids } }, include: { client: { select: { name: true } } } });
  return rows.map((x) => ({
    kind: "summary",
    id: x.id,
    clientId: x.clientId,
    clientName: x.client.name,
    title: `סיכום ${month(x.periodStart)}`,
    detail: clip(x.draft),
    since: x.generatedAt,
    by: null,
    href: `/app/clients/${x.clientId}#portal-summary`,
    actions: { approve: "אישור לפורטל", reject: { label: "ביטול הטיוטה", note: false } },
    recommend: { text: "לקרוא ולאשר לפורטל", why: "הלקוח יראה את הסיכום בפורטל רק אחרי האישור." },
    screen: {
      title: k("summary.title", { month: { date: x.periodStart, as: "month" } }),
      approve: k("summary.approve"),
      reject: k("summary.reject"),
      recommend: { text: k("summary.recommend"), why: k("summary.why") },
    },
  }));
}

async function guides(s: Scope): Promise<ApprovalItem[]> {
  if (!s.manager) return [];
  const current = await prisma.extractionGuide.findFirst({ where: { state: "APPROVED" }, orderBy: { version: "desc" }, select: { version: true } });
  // approveGuide refuses a draft older than the version in use.
  const rows = await prisma.extractionGuide.findMany({ where: { state: "DRAFT", version: { gt: current?.version ?? 0 } }, orderBy: { version: "asc" } });
  const names = await namesOf(rows.map((r) => r.createdById));
  return rows.map((g) => ({
    kind: "guide",
    id: g.id,
    clientId: null,
    clientName: null,
    title: `הנחיות החילוץ, גרסה ${g.version}`,
    detail: g.note ? clip(g.note) : null,
    since: g.createdAt,
    by: names.get(g.createdById ?? "") ?? null,
    href: "/app/extraction-guide",
    actions: { approve: "אישור הגרסה", reject: { label: "דחייה", note: true } },
    recommend: { text: "לקרוא את השינוי ולאשר", why: "ההנחיות קובעות מה Claude מחלץ מכל פגישה, מעכשיו." },
    screen: {
      title: k("guide.title", { version: String(g.version) }),
      approve: k("guide.approve"),
      reject: k("guide.reject"),
      recommend: { text: k("guide.recommend"), why: k("guide.why") },
    },
  }));
}

async function agentVersions(s: Scope): Promise<ApprovalItem[]> {
  if (!s.manager) return [];
  const rows = await prisma.agentVersion.findMany({ where: { state: "PENDING", agent: { archivedAt: null } }, orderBy: { submittedAt: "asc" }, include: { agent: { select: { slug: true, name: true } } } });
  const shared = await prisma.sharedBlockVersion.findMany({ where: { state: "PENDING" }, orderBy: { createdAt: "asc" }, include: { sharedBlock: { select: { title: true } } } });
  // 24.11.2026: a client's addition, versioned on its own, for the clients this manager has.
  const clientName = new Map(s.clients.map((c) => [c.id, c.name]));
  const additionRows = await prisma.agentClientAddition.findMany({ where: { state: "PENDING", clientId: { in: [...clientName.keys()] }, agent: { archivedAt: null } }, orderBy: { submittedAt: "asc" }, include: { agent: { select: { slug: true, name: true } } } });
  const names = await namesOf([...rows.map((r) => r.createdById), ...shared.map((r) => r.createdById), ...additionRows.map((r) => r.createdById)]);
  const additions: ApprovalItem[] = [];
  for (const a of additionRows) {
    const before = await prisma.agentClientAddition.findFirst({ where: { agentId: a.agentId, clientId: a.clientId, state: "APPROVED" }, orderBy: { version: "desc" }, select: { blocks: true } });
    const { changes } = diffBlocks(parseBlocks(before?.blocks), parseBlocks(a.blocks));
    const problems = await clientAdditionProblems(a);
    const name = `${a.agent.name}: תוספת ל${clientName.get(a.clientId) ?? "לקוח"}`;
    additions.push({
      kind: "agent",
      id: a.id,
      clientId: a.clientId,
      clientName: clientName.get(a.clientId) ?? null,
      title: `${name}, גרסה ${a.version}`,
      detail: a.changeNote ? clip(a.changeNote) : null,
      since: a.submittedAt ?? a.createdAt,
      by: names.get(a.createdById ?? "") ?? null,
      href: `/app/agents/${a.agent.slug}/instructions?client=${a.clientId}`,
      actions: { approve: "אישור הגרסה", reject: { label: "דחייה", note: true } },
      recommend: { text: "לקרוא את השינוי ולאשר", why: "התוספת מגיעה רק כשהסוכן עובד על הלקוח הזה, מהריצה הבאה. גרסת הסוכן לא משתנה." },
      preview: additionPreview(changes, problems.map((p) => p.text)),
      additionWords: { changes, problems },
      screen: {
        title: k("agentAddition.title", { agent: a.agent.name, client: clientName.get(a.clientId) ?? "", version: String(a.version) }),
        approve: k("agent.approve"),
        reject: k("agent.reject"),
        recommend: { text: k("agent.recommend"), why: k("agent.additionWhy") },
      },
    });
  }
  // Phase 3: a library block's version is decided with the agents it reaches.
  const library: ApprovalItem[] = shared.map((v) => ({
    kind: "agent",
    id: v.id,
    clientId: null,
    clientName: null,
    title: `ספריית קטעים: ${v.sharedBlock.title}, גרסה ${v.version}`,
    detail: v.changeNote ? clip(v.changeNote) : null,
    since: v.createdAt,
    by: names.get(v.createdById ?? "") ?? null,
    href: "/app/agents/library",
    actions: { approve: "אישור הגרסה", reject: { label: "דחייה", note: true } },
    recommend: { text: "לקרוא את השינוי ולאשר", why: "האישור כותב את הנוסח החדש בכל סוכן שמשתמש בקטע, כגרסה מאושרת חדשה שלו." },
    screen: {
      title: k("agentLibrary.title", { name: v.sharedBlock.title, version: String(v.version) }),
      approve: k("agent.approve"),
      reject: k("agent.reject"),
      recommend: { text: k("agent.recommend"), why: k("agentLibrary.why") },
    },
  }));
  return [...library, ...additions, ...rows.map((v): ApprovalItem => ({
    kind: "agent",
    id: v.id,
    clientId: null,
    clientName: null,
    title: `${v.agent.name}, גרסה ${v.version}`,
    detail: v.changeNote ? clip(v.changeNote) : null,
    since: v.submittedAt ?? v.createdAt,
    by: names.get(v.createdById ?? "") ?? null,
    href: `/app/agents/${v.agent.slug}/versions`,
    actions: { approve: "אישור הגרסה", reject: { label: "דחייה", note: true } },
    recommend: { text: "לקרוא את השינוי ולאשר", why: "הגרסה מגיעה לכל מי שמריץ את הסוכן, אחרי שהוא מאשר אותה אצלו." },
    screen: {
      title: k("agent.title", { name: v.agent.name, version: String(v.version) }),
      approve: k("agent.approve"),
      reject: k("agent.reject"),
      recommend: { text: k("agent.recommend"), why: k("agent.why") },
    },
  }))];
}

/// The steps of a process that are decisions, on the approvals screen. The
/// rest (a draft, fields to fill, access, an item not yet confirmed) are
/// on the process itself and in "שאלות ללקוח".
const DECISION_STEPS: NextStepKind[] = ["not_ready", "no_next_date", "review", "covered_tasks", "lessons"];

/// A process's decisions: for a manager, every process of their clients;
/// for anyone else, the processes they own (22.10.2026).
async function processes(s: Scope): Promise<ApprovalItem[]> {
  if (s.clients.length === 0) return [];
  const name = new Map(s.clients.map((c) => [c.id, c.name]));
  const rows = await processDecisions(
    s.clients.map((c) => c.id),
    (p) => s.manager || p.ownerId === s.user.id
  );
  const out: ApprovalItem[] = [];
  for (const r of rows) {
    const href = processHref(r.clientId, r.facts.id);
    for (const step of nextSteps(r.facts, s.manager)) {
      if (!DECISION_STEPS.includes(step.kind)) continue;
      // A process not yet approved, without dates, stops nothing yet: its
      // dates are part of writing it, on the process.
      if (step.kind === "no_next_date" && !step.blocking) continue;
      // 25.10.2026: a process in force that will not run (no owner, nothing
      // that sets it off, paused) is a decision; a draft not yet written is
      // work on the process itself.
      if (step.kind === "not_ready" && r.facts.status === "DRAFT") continue;
      out.push({
        kind: "process",
        id: `${r.facts.id}:${step.kind}`,
        clientId: r.clientId,
        clientName: name.get(r.clientId) ?? null,
        title: `${r.facts.code} ${r.facts.title}`,
        detail: step.title,
        since: r.updatedAt,
        by: null,
        href,
        actions: { approve: step.fix.kind === "op" ? step.fix.label : null, reject: null },
        recommend: step.recommend ? { text: step.recommend, why: step.why } : null,
        stepText: step.text,
        op: step.fix.kind === "op" ? step.fix.op : null,
        // "להערות" opens the lessons tab, where each one is decided, not
        // the steps, where the procedure is approved (19.11.2026).
        go: step.fix.kind === "op" ? null : { label: step.fix.label, href: step.kind === "lessons" ? `${href}?view=lessons` : href },
        blocking: step.blocking,
        deadline: r.deadline,
      });
    }
  }
  return out;
}

/// Ankora's own file: items uncertain only because Ankora wrote them, one
/// row per source, confirmed in one click (confirmInternalSource). The
/// proposed rules among them are their own rows, under "כללים".
async function internalItems(s: Scope): Promise<ApprovalItem[]> {
  if (!s.manager || s.internal.size === 0) return [];
  const ids = [...s.internal];
  const rules = await prisma.clientPolicy.findMany({
    where: { clientId: { in: ids }, status: "PROPOSED", deletedAt: null, knowledgeStatus: "UNCERTAIN", toResolve: SECONDARY_ONLY_TO_RESOLVE },
    select: { id: true, sources: true },
  });
  const ruleCodes = new Map<string, number>();
  for (const r of rules) for (const ref of (Array.isArray(r.sources) ? r.sources : []) as { code?: unknown }[]) if (typeof ref?.code === "string") ruleCodes.set(ref.code, (ruleCodes.get(ref.code) ?? 0) + 1);
  const sources = await loweredBySource(ids);
  const name = new Map(s.clients.map((c) => [c.id, c.name]));
  const updated = await prisma.clientSource.findMany({ where: { clientId: { in: ids }, code: { in: sources.map((x) => x.code) } }, select: { clientId: true, code: true, createdAt: true } });
  const since = new Map(updated.map((u) => [`${u.clientId}|${u.code}`, u.createdAt]));
  return sources
    .map((x) => ({ x, others: x.count - (ruleCodes.get(x.code) ?? 0) }))
    .filter(({ others }) => others > 0)
    .map(({ x, others }) => ({
      kind: "internal" as const,
      id: x.code,
      clientId: x.clientId,
      clientName: name.get(x.clientId) ?? null,
      title: `${others === 1 ? "פריט אחד" : `${others} פריטים`} מ"${x.title}"`,
      detail: "מסומנים לא ודאיים רק כי המקור הוא מסמך של אנקורה.",
      since: since.get(`${x.clientId}|${x.code}`) ?? new Date(0),
      by: null,
      href: `/app/clients/${x.clientId}?tab=file`,
      actions: { approve: "לאשר את כולם", reject: null },
      recommend: { text: "לאשר", why: "תיק פנימי: אנקורה היא הלקוח, ואין את מי לשאול. האישור נרשם ביומן, עם המקור." },
      screen: {
        title: k("internal.title", { count: others, source: x.title }),
        detail: k("internal.detail"),
        approve: k("internal.approve"),
        recommend: { text: k("internal.recommend"), why: k("internal.why") },
      },
      weight: others,
    }));
}

const AGREEMENT_LABELS: Record<string, string> = { CONFIDENTIALITY: "התחייבות לסודיות", DELETION_DECLARATION: "הצהרת מחיקה" };

/// Signed PDFs waiting to be checked, for an admin (assertAgreementAdmin).
async function checks(s: Scope): Promise<ApprovalItem[]> {
  if (s.user.role !== "SUPER_ADMIN" && s.user.role !== "ANKORA_ADMIN") return [];
  const rows = await prisma.agreementSignLink.findMany({
    where: { purpose: "PDF_UPLOAD", documentId: { not: null }, reviewedAt: null },
    select: { id: true, userId: true, kind: true, usedAt: true, createdAt: true, user: { select: { name: true } } },
  });
  return rows.map((x) => ({
    kind: "check",
    id: x.id,
    clientId: null,
    clientName: null,
    title: `${AGREEMENT_LABELS[x.kind] ?? "מסמך"} של ${x.user.name}`,
    detail: "PDF חתום שהועלה ומחכה לבדיקה.",
    since: x.usedAt ?? x.createdAt,
    by: x.user.name,
    href: `/app/users/${x.userId}`,
    actions: { approve: null, reject: null },
    recommend: { text: "לבדוק ולרשום", why: "בראש דף המשתמש: הקובץ, מה לבדוק בו, ורישום או החזרה עם סיבה. אפשר גם לבקש מ-Claude לבדוק." },
    go: { label: "לבדיקה", href: `/app/users/${x.userId}` },
    screen: {
      title: k("check.title", { document: k(x.kind === "CONFIDENTIALITY" || x.kind === "DELETION_DECLARATION" ? `check.documents.${x.kind}` : "check.documents.other"), name: x.user.name }),
      detail: k("check.detail"),
      recommend: { text: k("check.recommend"), why: k("check.why") },
      go: k("check.go"),
    },
  }));
}

/// Every approval waiting on this person. A source that fails is left out
/// and logged: a broken table is a shorter list, not a broken screen.
export async function collectApprovals(user: User): Promise<ApprovalItem[]> {
  const s = await scopeOf(user);
  const parts = await Promise.all(
    [tasks, exceptions, rules, procedures, processes, internalItems, knowledge, plans, summaries, guides, agentVersions, checks].map((read) =>
      read(s).catch((e: unknown) => {
        console.error(`approvals: ${read.name} failed`, e);
        return [] as ApprovalItem[];
      })
    )
  );
  return parts.flat();
}

/// The number beside "אישורים" in the menu and in the morning email:
/// what waits on this person. The knowledge part counts the proposals of
/// the meetings that are theirs (knowledgeMineRule), each proposal one,
/// as the review screen always counted; a meeting waiting for its client
/// counts as one for whoever sent it. Since 3.11.2026 the items that
/// entered a file on their own and still wait for a look count too, as
/// they do on the screen's "ידע מהחילוץ" (countAutoReview).
export async function countApprovals(user: User): Promise<number> {
  if (!can(user.role, "time_entry.create_self")) return 0;
  const [items, proposals, autoReview] = await Promise.all([collectApprovals(user).then(onlyMine), countMyPendingProposals(user), countAutoReview(user)]);
  return tabCounts(items, proposals + autoReview).all;
}

/// The proposals waiting on this person (22.10.2026). `everyone`: a
/// manager's "של כולם", the count the review screen showed before.
export async function countMyPendingProposals(user: User, options: { clientId?: string | null; everyone?: boolean } = {}): Promise<number> {
  if (options.everyone) return countPendingProposals(user, options.clientId ?? undefined);
  const manager = canManageClients(user.role);
  let clients = await listAccessibleClients(user);
  if (options.clientId) clients = clients.filter((c) => c.id === options.clientId);
  if (clients.length === 0) return 0;
  const am = new Map(clients.map((c) => [c.id, c.accountManagerId ?? null]));
  const [batches, rule] = await Promise.all([
    prisma.knowledgeBatch.findMany({
      where: { clientId: { in: [...am.keys()] }, closedAt: null, awaitingAssignment: false, proposals: { some: { state: "PENDING" } } },
      select: { clientId: true, createdById: true, _count: { select: { proposals: { where: { state: "PENDING" } } } } },
    }),
    knowledgeMineRule(user),
  ]);
  let n = 0;
  for (const b of batches) if (rule.isMine({ clientId: b.clientId, createdById: b.createdById, accountManagerId: am.get(b.clientId) ?? null })) n += b._count.proposals;
  if (options.clientId) return n;
  // A meeting waiting to be told whose it is: whoever sent it, or the
  // managers when nobody did (or the system account did, 27.12.2026),
  // and only with every candidate client.
  const accessible = new Set(clients.map((c) => c.id));
  const waiting = await prisma.knowledgeBatch.findMany({ where: { awaitingAssignment: true, closedAt: null }, select: { candidateClientIds: true, createdById: true } });
  return n + waiting.filter((b) => b.candidateClientIds.every((id) => accessible.has(id)) && (rule.sender(b.createdById) === user.id || (manager && !rule.sender(b.createdById)))).length;
}

/// Per client, for the link on the client's page.
export async function countApprovalsForClient(user: User, clientId: string): Promise<number> {
  const items = onlyMine(await collectApprovals(user)).filter((i) => i.clientId === clientId);
  return items.reduce((n, i) => n + (i.weight ?? 1), 0);
}

/// Per client, for every client at once (the clients screen, 3.11.2026):
/// one collection rather than one per card.
export async function countApprovalsByClient(user: User): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const i of onlyMine(await collectApprovals(user))) {
    if (!i.clientId) continue;
    out.set(i.clientId, (out.get(i.clientId) ?? 0) + (i.weight ?? 1));
  }
  return out;
}
