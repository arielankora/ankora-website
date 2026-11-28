import { describe, expect, it } from "vitest";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { addProcessDate } from "@/lib/app-domain/process-dates";

// "להוסיף מועד" on a process (3.11.2026): the date is created from the
// process and linked to it in one step. Its title is the process's, its
// responsible person the process's owner, with no reminders; dates the
// process already had stay linked.

const MONTHLY = { recurrence: "MONTHLY" as const, month: 1, day: 15, weekday: null, onceDate: null };

async function setup() {
  const client = await createTestClient();
  const { user } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const { user: owner } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  await prisma.userClientAccess.create({ data: { userId: user.id, clientId: client.id } });
  const process = await prisma.process.create({ data: { clientId: client.id, seq: 7, code: "P7", title: "תשלומי ספקים", ownerId: owner.id } });
  return { client, user, owner, process };
}

describe("addProcessDate", () => {
  it("creates a date named after the process, owned by its owner, and links it beside the dates it had", async () => {
    const { user, owner, process } = await setup();
    const first = await addProcessDate(user, process.id, MONTHLY);
    const second = await addProcessDate(user, process.id, { ...MONTHLY, day: 28 });

    const dates = await prisma.importantDate.findMany({ where: { processId: process.id, deletedAt: null }, orderBy: { day: "asc" }, include: { reminderRules: true } });
    expect(dates.map((d) => d.id)).toEqual([first.id, second.id]);
    expect(dates[0]).toMatchObject({ title: "P7 תשלומי ספקים", responsibleUserId: owner.id, recurrence: "MONTHLY", day: 15 });
    expect(dates[0].reminderRules).toEqual([]);
  });

  it("takes the person adding it as responsible when the process has no owner", async () => {
    const { user, process } = await setup();
    await prisma.process.update({ where: { id: process.id }, data: { ownerId: null } });
    const created = await addProcessDate(user, process.id, MONTHLY);
    expect(created.responsibleUserId).toBe(user.id);
  });

  it("refuses a process that does not exist, and a client the person does not work with", async () => {
    const { process } = await setup();
    const { user: stranger } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
    await expect(addProcessDate(stranger, "no-such-process", MONTHLY)).rejects.toMatchObject({ code: "processes.notFound" });
    await expect(addProcessDate(stranger, process.id, MONTHLY)).rejects.toThrow();
    expect(await prisma.importantDate.count({ where: { processId: process.id } })).toBe(0);
  });
});
