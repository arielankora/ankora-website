import { describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { addClientSource } from "@/lib/app-domain/client-sources";
import { addProcess, approveProcessVersion, saveProcessVersion } from "@/lib/app-domain/processes";
import { addSystemAccess } from "@/lib/app-domain/system-map";

// QA level 3 hunt, 13.12.2026. The follow-up the hunt of 6.12.2026 (#700,
// fixed in #706 for set_task_process) recommended: the connector tools
// that find a process or a system by name. A sensitive item, or a
// restricted one the person asking is not named on, never reaches Claude
// (canSendToAi): list_processes and get_client_file leave it out, and
// get_process with its exact name answers "No process".
//
// resolveProcess (lib/mcp/client-file-tools.ts) looks among every process
// of the client. Its "not found" and "matches several" answers spell out
// codes and titles, hidden ones too, and a match on a hidden process goes
// on to the tool. save_procedure_draft's step systems are looked up the
// same way, among every system in the client's map.
//
// Each case first checks that the item really is hidden from Claude
// (list_processes or get_client_file), so a case cannot pass for the wrong
// reason. Fixed 13.12.2026: both lookups choose only what canSendToAi allows.

vi.mock("@/lib/mcp/auth", () => ({
  actorFromAuthInfo: (authInfo: { extra: { user: User } }) => authInfo.extra.user,
}));

import { registerAnkoraTools } from "@/lib/mcp/tools";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools = new Map<string, Handler>();
registerAnkoraTools({ registerTool: (name: string, _c: unknown, h: Handler) => tools.set(name, h) } as never);

async function call(user: User, name: string, args: unknown) {
  const result = await tools.get(name)!(args, { http: { authInfo: { extra: { user } } } });
  return result.content.map((c) => c.text).join("");
}

const S1 = [{ code: "S1" }];
const HIDDEN = "פרט רפואי של עובד";
const RESTRICTED = "פיטורים שקטים";
const HIDDEN_SYSTEM = "מערכת שכר בכירים";

async function setup() {
  const client = await createTestClient({ name: "NUX" });
  const { user: hadas } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const { user: created } = await createTestUser({ role: "ANKORA_ADMIN" });
  const ariel = await prisma.user.update({ where: { id: created.id }, data: { canApproveExceptions: true } });
  await prisma.userClientAccess.create({ data: { userId: hadas.id, clientId: client.id } });
  await addClientSource(hadas, { clientId: client.id, kind: "TRANSCRIPT", title: "Nextage & Ankora" });
  const open = await addProcess(hadas, { clientId: client.id, title: "תשלומי ספקים", ownerId: hadas.id, triggerKinds: ["ON_DEMAND"], sources: S1 });
  const sensitive = await addProcess(ariel, { clientId: client.id, title: HIDDEN, ownerId: hadas.id, sensitivity: "SENSITIVE", triggerKinds: ["ON_DEMAND"], sources: S1 });
  await saveProcessVersion(ariel, sensitive.id, { steps: [{ title: "מעדכנים את התיק" }], baseVersion: 0 });
  await approveProcessVersion(ariel, sensitive.id, 1);
  await addProcess(ariel, { clientId: client.id, title: RESTRICTED, audience: "RESTRICTED", audienceUserIds: [ariel.id], triggerKinds: ["ON_DEMAND"], sources: S1 });
  return { client, hadas, ariel, open, sensitive };
}

async function assertHiddenFromClaude(hadas: User) {
  const list = await call(hadas, "list_processes", { client: "NUX" });
  expect(list).toContain("תשלומי ספקים");
  expect(list).not.toContain(HIDDEN);
  expect(list).not.toContain(RESTRICTED);
}

describe("connector lookups by name keep hidden processes and systems hidden", () => {
  it("a process name that matches nothing does not list hidden processes", async () => {
    const { hadas } = await setup();
    await assertHiddenFromClaude(hadas);
    const text = await call(hadas, "get_process", { client: "NUX", process: "תהליך שלא קיים" });
    expect(text).toContain("No process");
    expect(text).not.toContain(HIDDEN);
    expect(text).not.toContain(RESTRICTED);
  });

  it("a process name that matches several does not name a hidden one", async () => {
    const { hadas } = await setup();
    await assertHiddenFromClaude(hadas);
    // "פ" is in two titles: the sensitive one and the restricted one.
    const text = await call(hadas, "get_process", { client: "NUX", process: "פ" });
    expect(text).not.toContain(HIDDEN);
    expect(text).not.toContain(RESTRICTED);
  });

  it("start_process does not open a run of a sensitive process, or give its title", async () => {
    const { hadas, sensitive } = await setup();
    await assertHiddenFromClaude(hadas);
    const text = await call(hadas, "start_process", { client: "NUX", process: sensitive.code, date: "2026-12-14" });
    expect(text).not.toContain(HIDDEN);
    expect(await prisma.task.count({ where: { processId: sensitive.id } })).toBe(0);
  });

  it("save_procedure_draft does not list a restricted system when a step's system is not found", async () => {
    const { client, hadas, ariel, open } = await setup();
    const sys = await addSystemAccess(ariel, { clientId: client.id, systemName: HIDDEN_SYSTEM, sources: S1 });
    await prisma.systemAccess.update({ where: { id: sys.id }, data: { audience: "RESTRICTED", audienceUserIds: [ariel.id] } });
    const file = await call(hadas, "get_client_file", { client: "NUX" });
    expect(file).not.toContain(HIDDEN_SYSTEM);
    const text = await call(hadas, "save_procedure_draft", {
      client: "NUX",
      process: open.code,
      steps: [{ title: "מעלים חשבוניות", mode: "MANUAL", systems: ["מערכת שלא קיימת"] }],
    });
    expect(text).toContain("system");
    expect(text).not.toContain(HIDDEN_SYSTEM);
  });
});
