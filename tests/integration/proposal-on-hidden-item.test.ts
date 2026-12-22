import { describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";
import { addClientSource } from "@/lib/app-domain/client-sources";
import { addClientContact } from "@/lib/app-domain/client-contacts";
import { addClientFact, listClientFacts } from "@/lib/app-domain/client-facts";
import { approveProposal } from "@/lib/app-domain/knowledge-proposals";
import { listAutoReview } from "@/lib/app-domain/auto-apply";

// Weekly level-3 hunt, 22.12.2026: a proposal that updates an item the
// file already keeps as sensitive and restricted.
//
// Every check on a sensitive proposal (R6, approvalTier, isSensitive)
// reads the PROPOSAL's payload. An update says only what changes, so its
// payload does not say "SENSITIVE" even when the item it changes is, and
// nothing looks at the item. The result, all through the connector:
//
//   1. possibleMatches names the hidden item, with its id, and tells
//      Claude to send a SUPERSEDE of that id;
//   2. that SUPERSEDE enters on its own, though only an approver of
//      sensitive information may decide on it;
//   3. the review row then carries what the item said before, to Claude
//      and to an employee who may not see the item;
//   4. a pending update shows the same;
//   5. a new version of a sensitive fact is stored NORMAL and ALL_STAFF,
//      even when an approver approved it.
//
// Each `it.fails` is a known product bug: once fixed it turns red, and
// `.fails` comes off. The plain tests hold the setup, so a case cannot
// "fail as expected" because the item was never hidden.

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

const SECRET = "בטיפולים רפואיים עד מרץ";
const NAME = "דנה כהן";
const S1 = [{ code: "S1" }];

async function setup() {
  const client = await createTestClient({ name: "NUX" });
  // Anna works on the client, and may not see or approve what is hidden.
  const { user: anna } = await createTestUser({ role: "ANKORA_EMPLOYEE" });
  const { user: manager } = await createTestUser({ role: "SUPER_ADMIN" });
  await prisma.userClientAccess.create({ data: { userId: anna.id, clientId: client.id } });
  const source = await addClientSource(manager, { clientId: client.id, kind: "PERSON", title: "שיחה" });
  const hidden = { sensitivity: "SENSITIVE" as const, audience: "RESTRICTED" as const, audienceUserIds: [manager.id] };
  const contact = await addClientContact(manager, { clientId: client.id, name: NAME, role: "CFO", context: SECRET, ...hidden, sources: S1 });
  const fact = await addClientFact(manager, { clientId: client.id, kind: "NOTE", body: SECRET, ...hidden, sources: S1 });
  const propose = (item: Record<string, unknown>) => call(anna, "propose_knowledge", { client: "NUX", sourceCode: source.code, items: [{ reason: "נאמר בשיחה", confidence: "HIGH", ...item }] });
  const updateContact = (confidence: "HIGH" | "MEDIUM") =>
    propose({ target: "CONTACT", action: "SUPERSEDE", targetId: contact.id, confidence, payload: { knowledgeStatus: "CONFIRMED", role: "CEO", context: "חזרה לעבודה" } });
  const updateFact = () => propose({ target: "FACT", action: "SUPERSEDE", targetId: fact.id, confidence: "MEDIUM", payload: { knowledgeStatus: "CONFIRMED", kind: "NOTE", body: "חזרה לעבודה" } });
  return { client, anna, manager, contact, fact, propose, updateContact, updateFact };
}

const onlyProposal = () => prisma.knowledgeProposal.findFirstOrThrow({});

describe("the setup: the item really is hidden, and the proposal really arrives", () => {
  it("neither Claude nor the employee reads the item in the client's file", async () => {
    const { client, anna } = await setup();
    const file = await call(anna, "get_client_file", { client: "NUX" });
    expect(file).not.toContain(SECRET);
    expect(file).not.toContain(NAME);
    expect(JSON.stringify(await listClientFacts(anna, client.id))).not.toContain(SECRET);
  });

  it("an update of it is accepted as a proposal, at either level", async () => {
    const { updateContact, updateFact } = await setup();
    // The pending one first: after the other enters, it changes nothing.
    await updateContact("MEDIUM");
    await updateContact("HIGH");
    await updateFact();
    expect(await prisma.knowledgeProposal.count({ where: { action: "SUPERSEDE" } })).toBe(3);
  });
});

describe("a proposal about a sensitive, restricted item in the file", () => {
  it.fails("possibleMatches does not name it to Claude", async () => {
    const { propose } = await setup();
    const reply = await propose({ target: "CONTACT", payload: { knowledgeStatus: "CONFIRMED", name: "דנה", role: "CEO" } });
    expect(reply).not.toContain(NAME);
  });

  it.fails("an update of it does not enter the file with no person", async () => {
    const { updateContact } = await setup();
    await updateContact("HIGH");
    expect((await onlyProposal()).autoApplied).toBe(false);
  });

  it.fails("what it said before does not reach the employee on the list of what entered on its own", async () => {
    const { anna, updateContact } = await setup();
    await updateContact("HIGH");
    expect(JSON.stringify(await listAutoReview(anna))).not.toContain(SECRET);
  });

  it.fails("what it says now does not reach Claude beside a pending update", async () => {
    const { anna, updateContact } = await setup();
    await updateContact("MEDIUM");
    expect(await call(anna, "list_approvals", { kind: "knowledge" })).not.toContain(SECRET);
  });

  it.fails("a new version of a sensitive fact stays sensitive and restricted", async () => {
    const { manager, updateFact } = await setup();
    await updateFact();
    const { resultId } = await approveProposal(manager, (await onlyProposal()).id);
    const now = await prisma.clientFact.findUniqueOrThrow({ where: { id: resultId! }, select: { sensitivity: true, audience: true } });
    expect(now).toEqual({ sensitivity: "SENSITIVE", audience: "RESTRICTED" });
  });
});
