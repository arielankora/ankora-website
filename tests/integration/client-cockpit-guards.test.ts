import { describe, expect, it } from "vitest";
import { prisma } from "./setup";
import { createTestClient } from "./factories";
import { guardCounts } from "@/lib/app-domain/client-cockpit";

// 12.12.2026: the client overview's "מה שמור" card counts the file's
// guards across every kind of item in one query. Counted on a real
// database, because the query names eight tables and their columns.
describe("the overview's guards", () => {
  it("counts live items only, across kinds", async () => {
    const client = await createTestClient();
    const fact = (data: Record<string, unknown>) => prisma.clientFact.create({ data: { clientId: client.id, kind: "NOTE", body: "x", ...data } });
    await fact({ sensitivity: "SENSITIVE" });
    await fact({ doNotDisclose: "לא לספר לספק", clientVisible: true });
    await fact({ audience: "ACCOUNT_TEAM" });
    await fact({ sensitivity: "SENSITIVE", deletedAt: new Date() });
    await fact({ sensitivity: "SENSITIVE", supersededAt: new Date() });
    await prisma.clientPolicy.create({ data: { clientId: client.id, kind: "DISCLOSURE", title: "t", statement: "s", clientVisible: true } });
    await prisma.clientPolicy.create({ data: { clientId: client.id, kind: "DISCLOSURE", title: "t", statement: "s", clientVisible: true, retiredAt: new Date() } });

    expect(await guardCounts(client.id)).toEqual({ sensitive: 1, doNotDisclose: 1, restricted: 1, clientVisible: 2 });
  });
});
