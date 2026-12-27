import "server-only";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canManageClients } from "@/lib/app-auth/permissions";
import { extractionAccountEmails } from "@/lib/comms/extraction-account";
import { knowledgeBatchIsMine, knowledgeBatchSender } from "@/lib/approvals";

// Whose a knowledge batch is, for one person (lib/approvals.ts,
// knowledgeBatchIsMine). Read once per screen, count or tool call: the
// ids of the system account (the extraction account, by its configured
// email) and the clients this person is assigned to by a
// user_client_access row. One rule for the "שלי" list of "ידע מהחילוץ",
// the count beside "אישורים" and in the morning email, and list_approvals.

export type KnowledgeMineRule = {
  /// A batch on the queue: whether it waits on this person.
  isMine: (batch: { clientId: string; createdById: string | null; accountManagerId: string | null }) => boolean;
  /// The batch's human sender: null when nobody, or the system account, sent it.
  sender: (createdById: string | null) => string | null;
};

/// The users who are the system account, by email (case ignored).
export async function systemAccountIds(): Promise<Set<string>> {
  const emails = extractionAccountEmails();
  const rows = await prisma.user.findMany({ where: { OR: emails.map((email) => ({ email: { equals: email, mode: "insensitive" as const } })) }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

export async function knowledgeMineRule(user: User): Promise<KnowledgeMineRule> {
  const [system, access] = await Promise.all([
    systemAccountIds(),
    prisma.userClientAccess.findMany({ where: { userId: user.id }, select: { clientId: true } }),
  ]);
  const assigned = new Set(access.map((a) => a.clientId));
  const manager = canManageClients(user.role);
  const bySystem = (createdById: string | null) => !!createdById && system.has(createdById);
  return {
    isMine: (b) =>
      knowledgeBatchIsMine(
        { createdById: b.createdById, accountManagerId: b.accountManagerId, bySystem: bySystem(b.createdById) },
        { id: user.id, manager, assigned: assigned.has(b.clientId) }
      ),
    sender: (createdById) => knowledgeBatchSender({ createdById, bySystem: bySystem(createdById) }),
  };
}
