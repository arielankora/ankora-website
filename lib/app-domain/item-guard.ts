import "server-only";
import type { Prisma, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canManageClients } from "@/lib/app-auth/permissions";
import { canSeeKnowledgeItem, canSendToAi, type KnowledgeAudienceLike } from "@/lib/knowledge";

// Who may read an item of a client's file, asked about the item a proposal
// is about (level-3 hunt, 22.12.2026).
//
// A proposal that updates an item says only what changes, so its payload
// does not say that the item is sensitive or restricted. Every check on a
// sensitive proposal read the payload alone: an update of a sensitive
// contact entered on its own, and showed what the file said before to
// Claude. So the item itself is read here, and:
//
// - an update or a contradiction of a sensitive item is a sensitive
//   proposal (withItemSensitivity): R6 and every check on it apply;
// - what is hidden from a person, or from Claude, is not named or quoted
//   beside a proposal (itemGuards, with canSeeKnowledgeItem or canSendToAi).

export type ItemGuard = { sensitivity: string; audience: KnowledgeAudienceLike; audienceUserIds: string[] };

const SELECT = { id: true, sensitivity: true, audience: true, audienceUserIds: true } as const;

/// The marks of these items, by id. One query per kind of item. A kind
/// that carries no marks (a date, a domain, a task) has none.
export async function itemGuards(refs: { target: string; id: string | null | undefined }[]): Promise<Map<string, ItemGuard>> {
  const byTarget = new Map<string, Set<string>>();
  for (const r of refs) if (r.id) byTarget.set(r.target, (byTarget.get(r.target) ?? new Set()).add(r.id));
  const read = (target: string, ids: string[]) => {
    const where = { id: { in: ids } };
    if (target === "FACT") return prisma.clientFact.findMany({ where, select: SELECT });
    if (target === "CONTACT") return prisma.clientContact.findMany({ where, select: SELECT });
    if (target === "ORGANIZATION") return prisma.clientOrganization.findMany({ where, select: SELECT });
    if (target === "SYSTEM") return prisma.systemAccess.findMany({ where, select: SELECT });
    if (target === "REQUEST_TYPE") return prisma.requestType.findMany({ where, select: SELECT });
    if (target === "POLICY") return prisma.clientPolicy.findMany({ where, select: SELECT });
    if (target === "ENTITY") return prisma.clientEntity.findMany({ where, select: SELECT });
    if (target === "PROCESS") return prisma.process.findMany({ where, select: SELECT });
    return Promise.resolve([]);
  };
  const rows = (await Promise.all([...byTarget].map(([target, ids]) => read(target, [...ids])))).flat();
  return new Map(rows.map(({ id, ...guard }) => [id, guard]));
}

/// The payload of a proposal about a sensitive item, marked sensitive. An
/// item is taken off "sensitive" by a person on its own form, never by a
/// proposal, so a payload that says NORMAL is marked too.
export function markedSensitive(payload: Prisma.JsonValue): Prisma.JsonValue {
  return { ...((payload ?? {}) as Prisma.JsonObject), sensitivity: "SENSITIVE" };
}

/// A stored proposal as the checks should read it: marked sensitive when
/// the item it changes is, even if the item was marked after it arrived.
export async function withItemSensitivity<T extends { target: string; action: string; targetId: string | null; payload: Prisma.JsonValue }>(p: T): Promise<T> {
  if (p.action === "CREATE" || !p.targetId) return p;
  const guard = (await itemGuards([{ target: p.target, id: p.targetId }])).get(p.targetId);
  return guard?.sensitivity === "SENSITIVE" ? { ...p, payload: markedSensitive(p.payload) } : p;
}

/// Whether this person may read an item with these marks on the screens.
export function seesItem(actor: Pick<User, "id" | "role">, guard: ItemGuard | undefined, accountManagerId: string | null): boolean {
  return !guard || canSeeKnowledgeItem(guard, { id: actor.id, isManager: canManageClients(actor.role) }, accountManagerId);
}

/// Whether an item with these marks may be named or quoted to Claude, for
/// this person.
export function aiSeesItem(actor: Pick<User, "id" | "role">, guard: ItemGuard | undefined, accountManagerId: string | null): boolean {
  return !guard || (canSendToAi(guard, actor.id) && seesItem(actor, guard, accountManagerId));
}

/// A "it may be X in the file" flag about an item this reader may not see:
/// that there may be one is kept, which one is not.
export const HIDDEN_MATCH_MESSAGE = "ייתכן שהפריט כבר בתיק, בפריט רגיש או מוגבל. מי שרשאי לראות אותו בודק.";
export function withoutHiddenMatches<T extends { code: string; message: string; match?: { id: string; name: string } }>(flags: T[], hidden: (id: string) => boolean): T[] {
  return flags.map((f) => {
    if (f.code !== "SIMILAR" || !f.match || !hidden(f.match.id)) return f;
    const { match: _match, ...rest } = f;
    void _match;
    return { ...rest, message: HIDDEN_MATCH_MESSAGE } as T;
  });
}
