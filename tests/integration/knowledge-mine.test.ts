import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { collectApprovals, countApprovals, countMyPendingProposals } from "@/lib/app-domain/approvals";

// 27.12.2026: the daily extraction runs as the system account (Ankora
// Ops), so it created almost every batch. An employee assigned to a
// client who is not its account manager saw none of its proposals under
// "שלי", and a client with no account manager had them shown to nobody.
// Now a batch waits also on whoever is assigned to the client, and one
// the system account sent counts as sent by nobody.

vi.mock("@/lib/mcp/auth", () => ({
  actorFromAuthInfo: (authInfo: { extra: { user: User } }) => authInfo.extra.user,
}));

import { registerAnkoraTools } from "@/lib/mcp/tools";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
type Validated = { value?: unknown; issues?: readonly { message: string }[] };
type Schema = { "~standard": { validate: (v: unknown) => Validated | Promise<Validated> } };
const tools = new Map<string, { schema: Schema; handler: Handler }>();
registerAnkoraTools({ registerTool: (name: string, c: { inputSchema: Schema }, h: Handler) => tools.set(name, { schema: c.inputSchema, handler: h }) } as never);

async function call(user: User, name: string, args: unknown): Promise<string> {
  const tool = tools.get(name)!;
  const validated = await tool.schema["~standard"].validate(args);
  if (validated.issues) throw new Error(`schema refused ${name}: ${validated.issues.map((i) => i.message).join("; ")}`);
  const result = await tool.handler(validated.value, { http: { authInfo: { extra: { user } } } });
  return result.content[0].text;
}

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.COMMS_EXTRACTION_ACCOUNTS;
  process.env.COMMS_EXTRACTION_ACCOUNTS = "";
});
afterEach(() => {
  if (saved === undefined) delete process.env.COMMS_EXTRACTION_ACCOUNTS;
  else process.env.COMMS_EXTRACTION_ACCOUNTS = saved;
});

async function setup(opts: { accountManager: boolean }) {
  const client = await createTestClient({ name: "NUX" });
  const { user: ops } = await createTestUser({ role: "SUPER_ADMIN", email: "ops@ankora.co.il" });
  const { user: maor } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const { user: noa } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const { user: anna } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const { user: ariel } = await createTestUser({ role: "ANKORA_ADMIN" });
  // Maor and Anna work on the client; Noa works on another one.
  for (const u of [maor, anna]) await prisma.userClientAccess.create({ data: { userId: u.id, clientId: client.id } });
  const other = await createTestClient({ name: "Other" });
  await prisma.userClientAccess.create({ data: { userId: noa.id, clientId: other.id } });
  if (opts.accountManager) await prisma.client.update({ where: { id: client.id }, data: { accountManagerId: anna.id } });
  const batch = await prisma.knowledgeBatch.create({ data: { clientId: client.id, createdById: ops.id } });
  for (const n of [1, 2]) await prisma.knowledgeProposal.create({ data: { batchId: batch.id, clientId: client.id, target: "FACT", payload: { kind: "NOTE", body: `פריט ${n}` }, reason: "בדיקה" } });
  return { client, ops, maor, noa, anna, ariel, batch };
}

const mineRow = async (u: User, clientId: string) => (await collectApprovals(u)).find((i) => i.kind === "knowledge" && i.clientId === clientId)?.mine;

describe("a batch the system account sent", () => {
  it("waits on an assigned employee who is not the account manager: count, badge and row", async () => {
    const { client, maor, anna, ariel } = await setup({ accountManager: true });
    expect(await countMyPendingProposals(maor)).toBe(2);
    expect(await countMyPendingProposals(maor, { clientId: client.id })).toBe(2);
    expect(await countApprovals(maor)).toBe(2);
    expect(await mineRow(maor, client.id)).toBe(true);
    // The account manager still has it; a manager not on the client does not.
    expect(await countMyPendingProposals(anna)).toBe(2);
    expect(await countMyPendingProposals(ariel, { clientId: client.id })).toBe(0);
    expect(await mineRow(ariel, client.id)).toBe(false);
    expect(await countMyPendingProposals(ariel, { clientId: client.id, everyone: true })).toBe(2);
  });

  it("goes to the managers when the client has no account manager, as one nobody sent", async () => {
    const { client, ariel, ops, maor } = await setup({ accountManager: false });
    expect(await countMyPendingProposals(ariel, { clientId: client.id })).toBe(2);
    expect(await mineRow(ariel, client.id)).toBe(true);
    // The system account itself is a manager too: it sees it as unowned.
    expect(await countMyPendingProposals(ops, { clientId: client.id })).toBe(2);
    expect(await countMyPendingProposals(maor, { clientId: client.id })).toBe(2);
  });

  it("does not wait on an employee who is not on the client", async () => {
    const { client, noa } = await setup({ accountManager: false });
    expect(await countMyPendingProposals(noa)).toBe(0);
    expect(await mineRow(noa, client.id)).toBeUndefined();
  });

  it("a meeting waiting for its client goes to the managers, as one nobody sent", async () => {
    const { client, ops, ariel, maor } = await setup({ accountManager: true });
    await prisma.knowledgeBatch.create({ data: { clientId: client.id, createdById: ops.id, awaitingAssignment: true, candidateClientIds: [client.id] } });
    expect(await countMyPendingProposals(ariel)).toBe(1);
    expect(await countMyPendingProposals(maor)).toBe(2);
  });

  it("reaches an assigned employee through list_approvals, and not an unassigned one", async () => {
    const { maor, noa, batch } = await setup({ accountManager: true });
    const forMaor = JSON.parse(await call(maor, "list_approvals", { kind: "knowledge" })) as { approvals: { id: string; proposals?: unknown[] }[] };
    const row = forMaor.approvals.find((a) => a.id === batch.id);
    expect(row).toBeDefined();
    expect(row?.proposals).toHaveLength(2);
    const forNoa = JSON.parse(await call(noa, "list_approvals", { kind: "knowledge" })) as { approvals: { id: string }[] };
    expect(forNoa.approvals.some((a) => a.id === batch.id)).toBe(false);
  });
});

describe("a batch a person sent", () => {
  it("still waits on its sender, the account manager and now whoever is assigned", async () => {
    const { client, maor, anna, ariel } = await setup({ accountManager: true });
    const { user: hadas } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
    await prisma.userClientAccess.create({ data: { userId: hadas.id, clientId: client.id } });
    await prisma.knowledgeBatch.updateMany({ where: { clientId: client.id }, data: { createdById: hadas.id } });
    for (const u of [hadas, anna, maor]) expect(await countMyPendingProposals(u, { clientId: client.id })).toBe(2);
    expect(await countMyPendingProposals(ariel, { clientId: client.id })).toBe(0);
  });
});
