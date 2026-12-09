import { describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { addClientSource } from "@/lib/app-domain/client-sources";
import { addProcess, listProcesses } from "@/lib/app-domain/processes";
import { processesToLink, setTaskProcess } from "@/lib/app-domain/tasks";

// QA level 3, 6.12.2026. A process can be hidden: SENSITIVE never goes to
// Claude (canSendToAi), and RESTRICTED is seen only by the people named on
// it and by managers (canSeeKnowledgeItem). list_processes, get_process
// and the processes screen all honour that. Linking a task to a process
// ("ריצה של תהליך") does not:
//
//   - set_task_process (lib/mcp/task-extra-tools.ts) resolves the name
//     against every process of the client, with no canSendToAi filter. A
//     name that does not match returns the whole list to Claude, hidden
//     processes included, and a code links a hidden process and answers
//     with its title.
//   - get_task's runOf (runFacts in the same file) reads the linked
//     process's code and title with no filter, although the same function
//     already hides a restricted approver's name.
//   - setTaskProcess (lib/app-domain/tasks.ts), behind the screen's
//     RunOfPicker, accepts a process the employee cannot see. The task
//     page builds the picker's list with its own prisma.process.findMany,
//     so the picker also shows a restricted process's code and title.
//
// Fixed on ops/hide-process-on-task-link: each case below holds the fix.

vi.mock("@/lib/mcp/auth", () => ({
  actorFromAuthInfo: (authInfo: { extra: { user: User } }) => authInfo.extra.user,
}));

import { registerAnkoraTools } from "@/lib/mcp/tools";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools = new Map<string, Handler>();
registerAnkoraTools({ registerTool: (name: string, _c: unknown, h: Handler) => tools.set(name, h) } as never);

async function call(user: User, name: string, args: unknown) {
  const result = await tools.get(name)!(args, { http: { authInfo: { extra: { user } } } });
  const text = result.content.map((c) => c.text).join("");
  try {
    return { json: JSON.parse(text), text, isError: !!result.isError };
  } catch {
    return { json: null, text, isError: !!result.isError };
  }
}

const S1 = [{ code: "S1" }];
const OPEN_TITLE = "תשלומי ספקים";
const SENSITIVE_TITLE = "סיום העסקה של עובדת";
const RESTRICTED_TITLE = "מיזוג עם מתחרה";

async function setup() {
  const client = await createTestClient({ name: "NUX" });
  const { user: h } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const hadas = await prisma.user.update({ where: { id: h.id }, data: { name: "Hadas" } });
  const { user: ariel } = await createTestUser({ role: "ANKORA_ADMIN" });
  await prisma.userClientAccess.create({ data: { userId: hadas.id, clientId: client.id } });
  await addClientSource(hadas, { clientId: client.id, kind: "TRANSCRIPT", title: "Kickoff" });
  const open = await addProcess(hadas, { clientId: client.id, title: OPEN_TITLE, ownerId: hadas.id, triggerKinds: ["ON_DEMAND"], sources: S1 });
  const sensitive = await addProcess(ariel, { clientId: client.id, title: SENSITIVE_TITLE, ownerId: ariel.id, triggerKinds: ["ON_DEMAND"], sources: S1, sensitivity: "SENSITIVE" });
  const restricted = await addProcess(ariel, {
    clientId: client.id,
    title: RESTRICTED_TITLE,
    ownerId: ariel.id,
    triggerKinds: ["ON_DEMAND"],
    sources: S1,
    audience: "RESTRICTED",
    audienceUserIds: [ariel.id],
  });
  const task = await prisma.task.create({ data: { clientId: client.id, title: "תשלומים 25.12", assignedToId: hadas.id } });
  return { client, hadas, ariel, open, sensitive, restricted, task };
}

describe("a hidden process stays hidden when a task is linked to it", () => {
  it("baseline: list_processes and the processes screen hide both from the employee", async () => {
    const { client, hadas, open, sensitive, restricted } = await setup();
    const listed = await call(hadas, "list_processes", { client: "NUX" });
    expect(listed.text).toContain(OPEN_TITLE);
    expect(listed.text).not.toContain(SENSITIVE_TITLE);
    expect(listed.text).not.toContain(RESTRICTED_TITLE);
    const screen = (await listProcesses(hadas, client.id)).map((p) => p.id);
    expect(screen).toContain(open.id);
    expect(screen).toContain(sensitive.id); // sensitive is on the screen; only Claude may not read it
    expect(screen).not.toContain(restricted.id);
  });

  it("baseline: set_task_process links a visible process by code", async () => {
    const { hadas, open, task } = await setup();
    const linked = await call(hadas, "set_task_process", { taskId: task.id, process: open.code });
    expect(linked.json.runOf).toEqual({ code: open.code, title: OPEN_TITLE });
  });

  it("set_task_process with a name that matches nothing does not list hidden processes to Claude", async () => {
    const { hadas, task } = await setup();
    const miss = await call(hadas, "set_task_process", { taskId: task.id, process: "תהליך שלא קיים" });
    expect(miss.text).toContain(OPEN_TITLE); // the list is there
    expect(miss.text).not.toContain(SENSITIVE_TITLE);
    expect(miss.text).not.toContain(RESTRICTED_TITLE);
  });

  it("set_task_process does not link a sensitive process by its code, nor answer with its title", async () => {
    const { hadas, sensitive, task } = await setup();
    const linked = await call(hadas, "set_task_process", { taskId: task.id, process: sensitive.code });
    expect(linked.text).not.toContain(SENSITIVE_TITLE);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).processId).toBeNull();
  });

  it("get_task does not read a sensitive process's title into runOf", async () => {
    const { ariel, hadas, sensitive, task } = await setup();
    // A manager links it on the screen; the employee then asks Claude about the task.
    await setTaskProcess(ariel, task.id, sensitive.id);
    const read = await call(hadas, "get_task", { taskId: task.id });
    expect(read.json).not.toBeNull();
    expect(read.text).not.toContain(SENSITIVE_TITLE);
    expect(read.json.runOf).toEqual({ code: sensitive.code, title: null, hidden: true });
  });

  it("the task screen's picker offers only what the employee sees on the processes screen", async () => {
    const { client, hadas, ariel, open, sensitive, restricted } = await setup();
    const mine = (await processesToLink(hadas, client.id)).map((p) => p.id);
    expect(mine).toEqual([open.id, sensitive.id]);
    // A manager still sees and links everything on the screen.
    expect((await processesToLink(ariel, client.id)).map((p) => p.id)).toContain(restricted.id);
  });

  it("a manager still links a restricted process on the screen", async () => {
    const { ariel, restricted, task } = await setup();
    await setTaskProcess(ariel, task.id, restricted.id);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).processId).toBe(restricted.id);
  });

  it("the screen's setTaskProcess refuses a restricted process the employee cannot see", async () => {
    const { hadas, restricted, task } = await setup();
    await expect(setTaskProcess(hadas, task.id, restricted.id)).rejects.toMatchObject({ name: "DomainError", code: "tasks.processNotOfClient" });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).processId).toBeNull();
  });
});
