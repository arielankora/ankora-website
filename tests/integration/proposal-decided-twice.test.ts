import { expect, it } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { approveProposal, proposeKnowledge, proposalToTask, rejectProposal } from "@/lib/app-domain/knowledge-proposals";

// Weekly level-3 hunt, 22.12.2026: two decisions on one proposal at the
// same moment (two people, or a person on the screen and Claude).
//
// approveProposal read that the proposal was PENDING, wrote the item to
// the file, and only then marked the proposal, with no condition on its
// state, so a second decision that had read PENDING went through too: two
// items from one proposal, or an item from a proposal also rejected.
// Fixed on 26.12.2026: each decision claims the row before it writes
// (claimProposal), and a write that fails gives it back.
//
// Not left to timing: a lock on client_facts lets both decisions read, and
// holds the write of the item until both are past the check.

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

it("approved twice at once, one item enters the file", async () => {
  const { user, id } = await pendingFact();
  await together(() => approveProposal(user, id), () => approveProposal(user, id));
  expect(await prisma.clientFact.count()).toBe(1);
});

it("approved and rejected at once, only one of the two is taken", async () => {
  const { user, id } = await pendingFact();
  const r = await together(() => approveProposal(user, id), () => rejectProposal(user, id, "לא נכון"));
  expect(S(r)).toBe(1);
});

it("opened as a task and approved at once, only one of the two is taken", async () => {
  const { user, id } = await pendingFact();
  const r = await together(() => approveProposal(user, id), () => proposalToTask(user, id, { title: "לבדוק את ימי העבודה" }));
  expect(S(r)).toBe(1);
  expect((await prisma.clientFact.count()) + (await prisma.task.count())).toBe(1);
});

it("a write that fails leaves the proposal waiting, in an open batch", async () => {
  const { user, id } = await pendingFact();
  // The database refuses this one text, for as long as the constraint is on.
  await prisma.$executeRawUnsafe(`ALTER TABLE "client_facts" ADD CONSTRAINT qa_refuse CHECK (body <> 'עובדים גם בימי שישי')`);
  try {
    await expect(approveProposal(user, id)).rejects.toThrow();
  } finally {
    await prisma.$executeRawUnsafe(`ALTER TABLE "client_facts" DROP CONSTRAINT qa_refuse`);
  }
  expect(await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id }, include: { batch: true } })).toMatchObject({ state: "PENDING", decidedById: null, decidedAt: null, batch: { closedAt: null } });
  await approveProposal(user, id);
  expect(await prisma.clientFact.count()).toBe(1);
});
