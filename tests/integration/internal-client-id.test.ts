import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "./setup";
import { createTestClient } from "./factories";
import { isInternalClient } from "@/lib/app-domain/internal-client-id";

// Whether a client is Ankora's own file decides the weight of its sources
// (client-sources.ts) and of knowledge proposed for it: there, what a
// person in Ankora says is the primary source. The flag answers, and the
// client the employee lifecycle names answers too, in case the flag was
// never set on it.

const saved = process.env.INTERNAL_CLIENT_ID;
afterEach(() => {
  if (saved === undefined) delete process.env.INTERNAL_CLIENT_ID;
  else process.env.INTERNAL_CLIENT_ID = saved;
});

describe("isInternalClient", () => {
  it("is true for the client flagged internal, and false for any other", async () => {
    delete process.env.INTERNAL_CLIENT_ID;
    const own = await createTestClient({ name: "בדיקה פנימית" });
    await prisma.client.update({ where: { id: own.id }, data: { isInternal: true } });
    const other = await createTestClient();
    expect(await isInternalClient(own.id)).toBe(true);
    expect(await isInternalClient(other.id)).toBe(false);
  });

  it("is true for the client the lifecycle names, even without the flag", async () => {
    const named = await createTestClient();
    process.env.INTERNAL_CLIENT_ID = named.id;
    expect(await isInternalClient(named.id)).toBe(true);
  });

  it("is false for a deleted client and for an id that does not exist", async () => {
    delete process.env.INTERNAL_CLIENT_ID;
    const gone = await createTestClient();
    await prisma.client.update({ where: { id: gone.id }, data: { isInternal: true, deletedAt: new Date() } });
    expect(await isInternalClient(gone.id)).toBe(false);
    expect(await isInternalClient("no-such-client")).toBe(false);
  });
});
