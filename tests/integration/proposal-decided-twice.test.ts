import { expect, it } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { approveProposal, proposeKnowledge, rejectProposal } from "@/lib/app-domain/knowledge-proposals";

// Weekly level-3 hunt, 22.12.2026: two decisions on one proposal at the
// same moment (two people, or a person on the screen and Claude).
//
// approveProposal reads that the proposal is PENDING, writes the item to
// the file, and only then marks the proposal, with no condition on its
// state. A second decision that read PENDING before the mark goes through
// too: two items from one proposal, or an item in the file from a
// proposal that also has a rejection in the audit log. revertProposal
// already claims the row first, for this reason.
//
// Not left to timing: a lock on client_facts lets both decisions read, and
// holds the write of the item until both are past the check. Each
// `it.fails` is a known product bug: once fixed it turns red, and
// `.fails` comes off.

const S = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "fulfilled").length;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function pendingFact(): Promise<{ user: User; id: string }> {
  const client = await createTestClient({ name: "NUX" });
  const { user } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  await prisma.userClientAccess.create({ data: { userId: user.id, clientId: client.id } });
  await proposeKnowledge(user, {
    clientId: client.id,
    source: { kind: "TRANSCRIPT", title: "שיחה", externalIds: ["ff-twice"] },
    items: [{ target: "FACT", payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body: "עובדים גם בימי שישי" }, reason: "נאמר בשיחה" }],
  });
  return { user, id: (await prisma.knowledgeProposal.findFirstOrThrow({})).id };
}

/// Runs `first`, and `second` once `first` waits to write the item. The
/// lock is let go when `second` waits too or is done, or after 3 seconds.
async function together(first: () => Promise<unknown>, second: () => Promise<unknown>) {
  let running: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`LOCK TABLE "client_facts" IN EXCLUSIVE MODE`);
      const waiting = async () =>
        Number((await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM pg_locks WHERE relation = 'client_facts'::regclass AND NOT granted`))[0].n);
      const until = async (done: () => Promise<boolean>) => {
        for (let i = 0; i < 60 && !(await done()); i++) await sleep(50);
      };
      const a = first();
      a.catch(() => {});
      await until(async () => (await waiting()) >= 1);
      let settled = false;
      const b = second().finally(() => (settled = true));
      b.catch(() => {});
      await until(async () => settled || (await waiting()) >= 2);
      running = Promise.allSettled([a, b]);
    },
    { timeout: 20_000 }
  );
  return (await running)!;
}

it("one after the other, the second decision is refused", async () => {
  const { user, id } = await pendingFact();
  await approveProposal(user, id);
  await expect(approveProposal(user, id)).rejects.toThrow("כבר הוחלט");
  expect(await prisma.clientFact.count()).toBe(1);
});

it.fails("approved twice at once, one item enters the file", async () => {
  const { user, id } = await pendingFact();
  await together(() => approveProposal(user, id), () => approveProposal(user, id));
  expect(await prisma.clientFact.count()).toBe(1);
});

it.fails("approved and rejected at once, only one of the two is taken", async () => {
  const { user, id } = await pendingFact();
  const r = await together(() => approveProposal(user, id), () => rejectProposal(user, id, "לא נכון"));
  expect(S(r)).toBe(1);
});
