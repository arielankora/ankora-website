import "server-only";
import type { User } from "@prisma/client";
import { assertCan, can } from "@/lib/app-auth/permissions";
import { listAccessibleClients } from "@/lib/app-domain/clients";
import { listCategories } from "@/lib/app-domain/categories";
import { listUsers } from "@/lib/app-domain/users";
import { OPEN_STATUSES, assignableUsers, listTasks, taskColleagues } from "@/lib/app-domain/tasks";
import { describeResolveFailure, resolveByName, normalizeName } from "@/lib/mcp/resolve";
import { prisma } from "@/lib/prisma";
import {
  excludeDemoCategories,
  pickCategory,
  type CategoryPick,
  type PickCandidate,
  type PickHistory,
} from "@/lib/mcp/category-pick";
import { serializeTeamMember } from "@/lib/mcp/serialize";
import { AI_ALLOWED_TASK_WHERE, AI_EXCLUDED_TOOL_MESSAGE, taskAiExclusion } from "@/lib/ai-exclusion";

// Phase 14 (MCP server writes, docs/adr/0005): turning the names a model
// says into the ids the domain layer wants.
//
// Every function here resolves against what THIS ACTOR may see - never a
// global list - so the lookup itself can never disclose a client or a
// colleague the caller has no right to know about. That is why each takes
// `actor` rather than a pre-fetched list.
//
// The matching rules live in lib/mcp/resolve.ts, which is pure and unit
// tested; this module only supplies the candidates and the permission
// checks. It stays thin on purpose.

/// The shapes this module reads, declared structurally rather than
/// imported from Prisma's generated types. Callback parameters are
/// checked bivariantly, so these accept the richer real rows while
/// keeping the file honest about the handful of fields it touches - and
/// they keep it typechecking in an environment where `prisma generate`
/// has not run (see tests/unit/reports.test.ts on that limitation).
type Named = { id: string; name: string };
type TeamMember = Named & { email: string };
type CategoryRow = Named & { active: boolean; visibility: string; clientId: string | null };
/// A task as the resolver sees it: `name` is the title (resolveByName
/// matches on `name`), and the client rides along so callers do not need
/// a second query for it.
type TaskCandidate = Named & { clientId: string; clientName: string | null };
type UserRow = TeamMember & { role: string; status: string; deletedAt: Date | null };

export type Lookup<T> = { ok: true; value: T } | { ok: false; message: string };

/// Resolves a client name against the clients this actor may log time
/// against. Admins see every active client; an employee sees only their
/// assigned ones, so the same name can resolve for one user and be
/// refused for another - which is correct.
///
/// 28.10.2026: a client marked "בלי AI" is not a candidate. Naming one gets
/// the "בלי AI" answer rather than "not found", so the model can tell the
/// user why instead of guessing at a typo; it never appears in the list of
/// near matches.
export async function lookupClient(actor: User, name: string): Promise<Lookup<Named>> {
  const clients: (Named & { aiExcluded?: boolean })[] = await listAccessibleClients(actor);
  const candidates: Named[] = clients.filter((c) => !c.aiExcluded).map((c) => ({ id: c.id, name: c.name }));
  const result = resolveByName(name, candidates);
  if (result.status === "ok") return { ok: true, value: result.match };
  const marked = clients.filter((c) => c.aiExcluded).map((c) => ({ id: c.id, name: c.name }));
  if (marked.length > 0 && resolveByName(name, marked).status === "ok") return { ok: false, message: AI_EXCLUDED_TOOL_MESSAGE };
  return { ok: false, message: describeResolveFailure(result, "client", candidates) };
}

/// Resolves a category name, scoped to one client.
///
/// A CLIENT-visibility category belongs to exactly one client and
/// `assertActiveTargets` in lib/app-domain/time-entries.ts rejects it for
/// any other, so filtering here means the model gets a useful "which of
/// these" message instead of a thrown error two calls later.
export async function lookupCategory(
  actor: User,
  clientId: string,
  name: string
): Promise<Lookup<Named>> {
  const [all, client] = await Promise.all([
    listCategories(),
    prisma.client.findUnique({ where: { id: clientId }, select: { name: true } }),
  ]);
  const usable = excludeDemoCategories(
    all.filter((c: CategoryRow) => c.active && (c.visibility === "GLOBAL" || c.clientId === clientId)),
    client?.name ?? null
  );
  const candidates: Named[] = usable.map((c: CategoryRow) => ({ id: c.id, name: c.name }));
  const result = resolveByName(name, candidates);
  if (result.status === "ok") return { ok: true, value: result.match };
  return { ok: false, message: describeResolveFailure(result, "category", candidates) };
}

/// The categories usable for one client, for the list tool and for error
/// messages. Same filter as lookupCategory, so what a model is shown is
/// exactly what it may then name.
export async function usableCategories(clientId: string) {
  const all = await listCategories();
  return all
    .filter((c: CategoryRow) => c.active && (c.visibility === "GLOBAL" || c.clientId === clientId))
    .map((c: CategoryRow & { description?: string | null }) => ({
      id: c.id,
      name: c.name,
      scope: c.visibility === "GLOBAL" ? "all clients" : "this client",
      // What goes there, in the admin's words (19.10.2026). A name like
      // "תקשורת מול הלקוח" says little on a client whose own work is
      // building the product; the description is what tells them apart.
      ...(c.description?.trim() ? { description: c.description.trim() } : {}),
    }));
}

/// Picks a category for a task that has none (15.10.2026). See
/// lib/mcp/category-pick.ts for why and how; this supplies the data.
///
/// Evidence is limited to what this actor may already see: earlier tasks
/// on the clients they work with, and time-entry notes on this client.
/// The pick can quote one of them back as its reason, so it must never
/// reach across a client the actor has no access to.
///
/// Null only when the client has no usable category at all.
export async function autoPickCategory(actor: User, clientId: string, text: string): Promise<CategoryPick | null> {
  const all = await listCategories();
  const usable = all.filter((c: CategoryRow) => c.active && (c.visibility === "GLOBAL" || c.clientId === clientId));
  if (usable.length === 0) return null;
  const candidates: PickCandidate[] = usable.map((c: CategoryRow & { description?: string | null }) => ({
    id: c.id,
    name: c.name,
    description: c.description ?? null,
  }));
  const usableIds = candidates.map((c) => c.id);

  const accessible: Named[] = await listAccessibleClients(actor);
  const since = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);

  const [tasks, notes, usage, taskUsage] = await Promise.all([
    prisma.task.findMany({
      where: {
        deletedAt: null,
        parentId: null,
        categoryId: { in: usableIds },
        clientId: { in: accessible.map((c) => c.id) },
        // 28.10.2026: a title can be quoted back as the reason for a
        // pick, so a "בלי AI" task is not evidence.
        ...AI_ALLOWED_TASK_WHERE,
      },
      orderBy: { createdAt: "desc" },
      take: 400,
      select: { categoryId: true, title: true },
    }),
    prisma.timeEntry.findMany({
      where: { deletedAt: null, clientId, categoryId: { in: usableIds }, note: { not: null }, OR: [{ taskId: null }, { task: AI_ALLOWED_TASK_WHERE }] },
      orderBy: { startAt: "desc" },
      take: 300,
      select: { categoryId: true, note: true },
    }),
    prisma.timeEntry.groupBy({
      by: ["categoryId"],
      where: { deletedAt: null, clientId, startAt: { gte: since } },
      _count: { _all: true },
    }),
    // Tasks count too (19.10.2026): on a client where most work is not
    // timed, such as the internal one, time alone made a fallback of a
    // category a handful of entries happened to use.
    prisma.task.groupBy({
      by: ["categoryId"],
      where: { deletedAt: null, parentId: null, clientId, categoryId: { in: usableIds }, createdAt: { gte: since } },
      _count: { _all: true },
    }),
  ]);

  const history: PickHistory[] = [
    ...tasks.map((t: { categoryId: string | null; title: string }) => ({ categoryId: t.categoryId as string, text: t.title })),
    ...notes.map((n: { categoryId: string; note: string | null }) => ({ categoryId: n.categoryId, text: n.note ?? "" })),
  ];
  const clientUsage = new Map<string, number>();
  for (const u of [...usage, ...taskUsage] as { categoryId: string | null; _count: { _all: number } }[]) {
    if (u.categoryId) clientUsage.set(u.categoryId, (clientUsage.get(u.categoryId) ?? 0) + u._count._all);
  }

  return pickCategory({ text, candidates, history, clientUsage });
}

/// A category by id, only if it is still usable for this client: active,
/// and global or this client's own. A task can carry a category an admin
/// has since retired, and a timer must not be started on it.
export async function usableCategoryById(clientId: string, categoryId: string): Promise<Named | null> {
  const all = await listCategories();
  const found = all.find(
    (c: CategoryRow) => c.id === categoryId && c.active && (c.visibility === "GLOBAL" || c.clientId === clientId)
  );
  return found ? { id: found.id, name: found.name } : null;
}

/// What update_task needs to know to fill a missing category: whether the
/// task has one, and the words to pick by. Called only after the task was
/// resolved through lookupTask/lookupTaskById, which already checked the
/// actor's access, so it reads by id alone.
export async function taskCategoryInfo(
  taskId: string
): Promise<{ categoryId: string | null; parentId: string | null; title: string; description: string | null } | null> {
  return prisma.task.findFirst({
    where: { id: taskId, deletedAt: null },
    select: { categoryId: true, parentId: true, title: true, description: true },
  });
}

/// Whether this actor may see other people's time at all.
///
/// `time_entry.edit_others` is not invented here: it is the permission the
/// admin screen (app/(product)/app/(authenticated)/time-entries/page.tsx)
/// and the CSV export route (app/api/time-entries/export/route.ts) both
/// already gate this exact data on. Using anything else would create a
/// second, diverging answer to the same question.
export function canSeeOthersTime(actor: User): boolean {
  return can(actor.role, "time_entry.edit_others");
}

/// Resolves a teammate by name or email, for the admin-only team tools.
///
/// Asserts the permission itself rather than trusting the caller: listing
/// colleagues is a disclosure in its own right, so it must not be
/// reachable even by a mistake in a tool's own gating.
export async function lookupTeamMember(
  actor: User,
  nameOrEmail: string
): Promise<Lookup<TeamMember>> {
  assertCan(actor.role, "time_entry.edit_others");

  const users = await listUsers();
  const active: UserRow[] = users.filter((u: UserRow) => !u.deletedAt && u.status === "ACTIVE");

  // An exact email match wins outright - it is unambiguous by definition,
  // and two people can share a first name far more easily than an address.
  const q = normalizeName(nameOrEmail);
  const byEmail = active.find((u: UserRow) => normalizeName(u.email) === q);
  if (byEmail) return { ok: true, value: { id: byEmail.id, name: byEmail.name, email: byEmail.email } };

  const candidates: TeamMember[] = active.map((u: UserRow) => ({ id: u.id, name: u.name, email: u.email }));
  const result = resolveByName(nameOrEmail, candidates);
  if (result.status === "ok") return { ok: true, value: result.match };
  return { ok: false, message: describeResolveFailure(result, "team member", candidates) };
}

// ------------------------------------------------------- Phase 16: tasks

/// Resolves the person a task is being assigned to.
///
/// Deliberately NOT lookupTeamMember(). That one asserts
/// `time_entry.edit_others` because it exists to unlock a colleague's
/// HOURS; assigning work is a much smaller thing to be allowed to do, and
/// gating it on the hours permission would have meant only admins could
/// hand out tasks. assignableUsers() in lib/app-domain/tasks.ts carries
/// the narrower rule - anyone who logs time, limited to colleagues who
/// share the client - and this function is a thin name-matcher over it.
///
/// The candidate list is per-client for the same reason: it is both the
/// correct scope and the smaller disclosure.
/// With no client (list_tasks' `person`, 17.12.2026), among the
/// colleagues who share any of the actor's clients: the same list as the
/// tasks screen's "אחראי" dropdown.
export async function lookupAssignee(
  actor: User,
  clientId: string | undefined,
  nameOrEmail: string
): Promise<Lookup<TeamMember>> {
  // Annotated rather than inferred, for the same reason the structural
  // types at the top of this file exist: without a generated Prisma
  // client the domain function's return type widens to `any`, and the
  // generic on resolveByName would silently fall back to NamedEntity.
  const rows: TeamMember[] = clientId ? await assignableUsers(actor, clientId) : await taskColleagues(actor);
  const candidates: TeamMember[] = rows.map((u: TeamMember) => ({
    id: u.id,
    name: u.name,
    email: u.email,
  }));

  const q = normalizeName(nameOrEmail);
  const byEmail = candidates.find((u: TeamMember) => normalizeName(u.email) === q);
  if (byEmail) return { ok: true, value: { id: byEmail.id, name: byEmail.name, email: byEmail.email } };

  const result = resolveByName(nameOrEmail, candidates);
  if (result.status === "ok") return { ok: true, value: result.match };
  return { ok: false, message: describeResolveFailure(result, "team member", candidates) };
}

/// Resolves a task by its title, among the tasks this actor may see.
///
/// Scoped to unfinished tasks by default: titles repeat across months
/// ("Monthly report"), and matching against the whole history would make
/// ambiguity the normal case rather than the exception. Pass
/// `includeClosed` when the user is plainly talking about something they
/// already finished.
export async function lookupTask(
  actor: User,
  title: string,
  opts: { clientId?: string; includeClosed?: boolean } = {}
): Promise<Lookup<TaskCandidate>> {
  const tasks = await listTasks(actor, {
    clientId: opts.clientId,
    statusIn: opts.includeClosed ? undefined : OPEN_STATUSES,
    // 28.10.2026: "בלי AI" tasks are not candidates (see lookupClient).
    forAi: true,
  });

  // resolveByName works on `name`; a task's is its title. The client rides
  // along so a tool can echo "on RIMED" back to the user, and so that
  // validating a new assignee or category does not need a second query
  // for the client the task actually sits on.
  const candidates: TaskCandidate[] = tasks.map(
    (t: { id: string; title: string; clientId: string; client?: { name: string } | null }) => ({
      id: t.id,
      name: t.title,
      clientId: t.clientId,
      clientName: t.client?.name ?? null,
    })
  );

  const result = resolveByName(title, candidates);
  if (result.status === "ok") return { ok: true, value: result.match };
  if (result.status === "none") {
    const all = await listTasks(actor, { clientId: opts.clientId, statusIn: opts.includeClosed ? undefined : OPEN_STATUSES });
    const marked = all.filter((t: { id: string }) => !candidates.some((c) => c.id === t.id)).map((t: { id: string; title: string }) => ({ id: t.id, name: t.title }));
    if (marked.length > 0 && resolveByName(title, marked).status === "ok") return { ok: false, message: AI_EXCLUDED_TOOL_MESSAGE };
  }
  return { ok: false, message: describeResolveFailure(result, "task", candidates) };
}

/// The same answer as lookupTask, from an exact id instead of a title.
///
/// "קדם עם קלוד" (10.10.2026). The prompt that button copies names its
/// task by id, because two open tasks can share a title and a plan saved
/// on the wrong one is worse than no plan. The id is never trusted for
/// access: it resolves only inside the clients this actor may see, and a
/// mistyped or foreign id gets the same "not found" as a missing one. A
/// one-character slip in a cuid matches nothing, so it fails safe rather
/// than landing on a neighbour.
export async function lookupTaskById(actor: User, taskId: string): Promise<Lookup<TaskCandidate>> {
  const id = taskId.trim();
  const notFound = { ok: false as const, message: `No task with id "${id}" is available to this user. Check the id, or name the task by its title instead.` };
  if (!id) return notFound;
  const task = await prisma.task.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      title: true,
      clientId: true,
      aiExcluded: true,
      client: { select: { name: true, aiExcluded: true } },
      parent: { select: { aiExcluded: true } },
    },
  });
  if (!task) return notFound;
  const accessible = await listAccessibleClients(actor);
  if (!accessible.some((c: Named) => c.id === task.clientId)) return notFound;
  // 28.10.2026: after the access check, so a marked task the actor cannot
  // see still reads as not found.
  if (taskAiExclusion(task)) return { ok: false, message: AI_EXCLUDED_TOOL_MESSAGE };
  return { ok: true, value: { id: task.id, name: task.title, clientId: task.clientId, clientName: task.client?.name ?? null } };
}

/// The team roster for the admin-only list tool. Same permission, same
/// reason.
/// The staff roster for list_team_members.
///
/// Employee lifecycle (15.10.2026): Ankora staff only by default. Client
/// portal users used to appear here too (a client's own contacts, with
/// their emails, handed to a model whose tool promised "Ankora staff";
/// the open question in tests/integration/mcp-lookup.test.ts), and
/// `includeClients` keeps them reachable for the one caller who means it.
/// `includeInactive` adds people who are invited or suspended, which is
/// what the onboarding and offboarding agents need to see; archived and
/// deleted accounts never appear.
export async function teamMembers(
  actor: User,
  opts: { includeClients?: boolean; includeInactive?: boolean } = {}
) {
  assertCan(actor.role, "time_entry.edit_others");
  const statuses = opts.includeInactive ? ["ACTIVE", "INVITED", "SUSPENDED"] : ["ACTIVE"];
  const users = await listUsers();
  return users
    .filter((u: UserRow) => !u.deletedAt && statuses.includes(u.status))
    .filter((u: UserRow) => opts.includeClients || u.role !== "CLIENT_USER")
    .map((u: UserRow & { lastLoginAt?: Date | null; lastSeenAt?: Date | null }) =>
      serializeTeamMember({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        status: u.status,
        lastLoginAt: u.lastLoginAt ?? null,
        lastSeenAt: u.lastSeenAt ?? null,
      })
    );
}

/// Resolves a staff member by name or email for the employee lifecycle
/// tools, whatever their status short of archived: the person being
/// onboarded is still INVITED and the person leaving is SUSPENDED, and
/// lookupTeamMember (ACTIVE only, for hours) would refuse both. Never a
/// client portal user. Same permission as the team tools.
export async function lookupStaffMember(actor: User, nameOrEmail: string): Promise<Lookup<TeamMember>> {
  assertCan(actor.role, "time_entry.edit_others");
  const users = await listUsers();
  const staff: UserRow[] = users.filter(
    (u: UserRow) => !u.deletedAt && u.status !== "ARCHIVED" && u.role !== "CLIENT_USER"
  );
  const q = normalizeName(nameOrEmail);
  const byEmail = staff.find((u: UserRow) => normalizeName(u.email) === q);
  if (byEmail) return { ok: true, value: { id: byEmail.id, name: byEmail.name, email: byEmail.email } };
  const candidates: TeamMember[] = staff.map((u: UserRow) => ({ id: u.id, name: u.name, email: u.email }));
  const result = resolveByName(nameOrEmail, candidates);
  if (result.status === "ok") return { ok: true, value: result.match };
  return { ok: false, message: describeResolveFailure(result, "staff member", candidates) };
}
