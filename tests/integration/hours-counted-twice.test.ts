import { expect, it, vi } from "vitest";
import { prisma } from "./setup";
import { createTestCategory, createTestClient, createTestTimeEntry, createTestUser } from "./factories";
import { getCurrentHourBank, loadPrepaidPackage, openHourBankCycle } from "@/lib/app-domain/hour-banks";
import { createManualEntry, deleteTimeEntry, OverlapError, restoreTimeEntry, stopTimer, updateTimeEntry } from "@/lib/app-domain/time-entries";

// Weekly level-3 hunt, 27.12.2026: can the same hours be counted twice?
//
// Two rules stand between a client and that. Two entries of one person on
// one client never overlap, and a package's balance moves into the next
// package once. Both are checked with a read and then written with nothing
// holding the answer still, and undoing a delete does not check at all.
// startTimer already does this right: it takes a lock per person first.
//
// Not left to timing: a lock on the written table lets both writers read,
// and holds the first write until both are past their check. Each
// `it.fails` is a known product bug: once fixed it turns red, and `.fails`
// comes off.

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ ok: true, providerMessageId: "test" })) }));

const HOUR = 3_600_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fulfilled = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "fulfilled").length;

async function setup() {
  const { user: admin } = await createTestUser({ role: "SUPER_ADMIN" });
  const { user: employee } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const client = await createTestClient({ name: "RIMED" });
  const other = await createTestClient({ name: "NUX" });
  await prisma.userClientAccess.create({ data: { userId: employee.id, clientId: client.id } });
  const category = await createTestCategory();
  const startAt = new Date(Date.now() - 3 * HOUR);
  const entry = { clientId: client.id, categoryId: category.id, startAt, endAt: new Date(startAt.getTime() + HOUR), note: "בדיקה", backdateReason: "בדיקה" };
  return { admin, employee, client, other, category, entry };
}

/// Runs `first`, and `second` once `first` waits to write `table`. The lock
/// is let go when `second` waits too or is done, or after 3 seconds.
async function together(table: "time_entries" | "hour_banks", first: () => Promise<unknown>, second: () => Promise<unknown>) {
  let running: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`LOCK TABLE "${table}" IN EXCLUSIVE MODE`);
      const waiting = async () =>
        Number((await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM pg_locks WHERE relation = '${table}'::regclass AND NOT granted`))[0].n);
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

const minutesOn = async (clientId: string) =>
  (await prisma.timeEntry.findMany({ where: { clientId, deletedAt: null } })).reduce((sum, e) => sum + (e.billableSeconds ?? 0) / 60, 0);

// --- Two entries on one client never overlap --------------------------------

it("sent one after the other, the second identical entry is refused", async () => {
  const { employee, client, entry } = await setup();
  await createManualEntry(employee, employee.id, entry);
  await expect(createManualEntry(employee, employee.id, entry)).rejects.toBeInstanceOf(OverlapError);
  expect(await minutesOn(client.id)).toBe(60);
});

it.fails("sent twice at once, one entry is recorded", async () => {
  const { employee, client, entry } = await setup();
  const save = () => createManualEntry(employee, employee.id, entry);
  await together("time_entries", save, save);
  expect(await minutesOn(client.id)).toBe(60);
});

it.fails("undoing a delete after the hour was reported again does not bring a second copy", async () => {
  const { employee, client, entry } = await setup();
  const wrong = await createManualEntry(employee, employee.id, entry);
  await deleteTimeEntry(employee, wrong.id);
  await createManualEntry(employee, employee.id, { ...entry, note: "אותה שעה, תיאור נכון" });
  await restoreTimeEntry(employee, wrong.id).catch(() => {});
  expect(await minutesOn(client.id)).toBe(60);
});

// --- A package's balance moves once -----------------------------------------

/// Ten hours bought, one used: nine left to carry.
async function withNineHoursLeft() {
  const s = await setup();
  await openHourBankCycle(s.admin, s.client.id, {
    cycleStart: new Date(Date.now() - 10 * 24 * HOUR),
    cycleEnd: new Date(Date.now() + 20 * 24 * HOUR),
    purchasedMinutes: 600,
    rolloverMode: "NONE",
  });
  await createTestTimeEntry({ userId: s.employee.id, clientId: s.client.id, categoryId: s.category.id, startAt: s.entry.startAt, endAt: s.entry.endAt });
  return s;
}

it("one load carries the nine hours left into the new package", async () => {
  const { admin, client } = await withNineHoursLeft();
  await loadPrepaidPackage(admin, client.id, { startAt: new Date(Date.now() - 1000), purchasedMinutes: 1800 });
  expect((await getCurrentHourBank(client.id))!.utilization.remainingMinutes).toBe(1800 + 540);
});

it.fails("two loads at once do not leave two open packages for one client", async () => {
  const { admin, client } = await withNineHoursLeft();
  // "Today" on the form means now, so two sends differ by a moment and the
  // unique index on (clientId, cycleStart) does not stop the second.
  const load = (msAgo: number) => () => loadPrepaidPackage(admin, client.id, { startAt: new Date(Date.now() - msAgo), purchasedMinutes: 1800 });
  const r = await together("hour_banks", load(2000), load(1000));
  expect(fulfilled(r)).toBeGreaterThan(0);
  expect(await prisma.hourBank.count({ where: { clientId: client.id, status: "OPEN", deletedAt: null } })).toBe(1);
});

it.fails("an hour recorded while a package is loaded is in the balance that moves, or is refused", async () => {
  const { admin, employee, client, entry } = await withNineHoursLeft();
  const late = { ...entry, startAt: new Date(entry.startAt.getTime() - 2 * HOUR), endAt: new Date(entry.startAt.getTime() - HOUR) };
  // The load has read the balance and waits to write; the entry goes in.
  await together(
    "hour_banks",
    () => loadPrepaidPackage(admin, client.id, { startAt: new Date(Date.now() - 1000), purchasedMinutes: 1800 }),
    () => createManualEntry(employee, employee.id, late)
  );
  const used = await minutesOn(client.id);
  expect((await getCurrentHourBank(client.id))!.utilization.remainingMinutes).toBe(1800 + 600 - used);
});

// --- An entry's task is a task of its own client ----------------------------

async function withForeignTask() {
  const s = await setup();
  const foreign = await prisma.task.create({ data: { clientId: s.other.id, title: "משימה של לקוח אחר" } });
  return { ...s, foreign };
}

it("a new entry with another client's task is refused", async () => {
  const { employee, entry, foreign } = await withForeignTask();
  await expect(createManualEntry(employee, employee.id, { ...entry, taskId: foreign.id })).rejects.toMatchObject({ code: "timeEntries.taskOtherClient" });
});

it.fails("stopping a timer does not attach it to another client's task", async () => {
  const { employee, entry, foreign } = await withForeignTask();
  const timer = await createTestTimeEntry({ userId: employee.id, clientId: entry.clientId, categoryId: entry.categoryId, startAt: entry.startAt, endAt: null });
  await stopTimer(employee, timer.id, { note: "בדיקה", taskId: foreign.id }).catch(() => {});
  expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id: timer.id } })).taskId).toBeNull();
});

it.fails("editing an entry does not attach it to another client's task", async () => {
  const { employee, entry, foreign } = await withForeignTask();
  const mine = await createManualEntry(employee, employee.id, entry);
  await updateTimeEntry(employee, mine.id, { taskId: foreign.id }).catch(() => {});
  expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id: mine.id } })).taskId).toBeNull();
});
