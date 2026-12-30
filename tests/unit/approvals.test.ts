import { describe, expect, it } from "vitest";
import {
  APPROVAL_TABS,
  approvalsHref,
  approvalsLine,
  bulkRuleGroups,
  forClient,
  knowledgeBatchIsMine,
  knowledgeBatchSender,
  onlyMine,
  parseApprovalsParams,
  questionsRedirect,
  sortByWaiting,
  tabCounts,
  visibleTabs,
  waitedLabel,
  type ApprovalItem,
} from "@/lib/approvals";

// "אישורים" (20.10.2026): one definition of the tabs, their order, what
// each counts and which a person sees.

const at = (d: string) => new Date(`${d}T09:00:00Z`);

function item(over: Partial<ApprovalItem>): ApprovalItem {
  return {
    kind: "rule",
    id: Math.random().toString(36).slice(2),
    clientId: "c1",
    clientName: "NUX",
    title: "כלל",
    since: at("2026-10-15"),
    href: "/app/clients/c1",
    actions: { approve: "אישור", reject: null },
    ...over,
  };
}

describe("approvals", () => {
  it("keeps the tabs in the agreed order, most urgent first, and only decisions", () => {
    expect(APPROVAL_TABS.map((t) => t.key)).toEqual(["all", "task", "exception", "rule", "procedure", "process", "internal", "knowledge", "plan", "summary", "guide", "agent", "check"]);
  });

  it("lists what waited longest first", () => {
    const rows = sortByWaiting([item({ title: "ב", since: at("2026-10-19") }), item({ title: "א", since: at("2026-10-10") }), item({ title: "ג", since: at("2026-10-19") })]);
    expect(rows.map((r) => r.title)).toEqual(["א", "ב", "ג"]);
  });

  it("counts a knowledge batch as its proposals", () => {
    const counts = tabCounts([item({ kind: "task" }), item({ kind: "rule" }), item({ kind: "rule" }), item({ kind: "knowledge", weight: 6 }), item({ kind: "process" })]);
    expect(counts.task).toBe(1);
    expect(counts.rule).toBe(2);
    expect(counts.knowledge).toBe(6);
    expect(counts.process).toBe(1);
    expect(counts.all).toBe(10);
  });

  it("takes the review screen's own count for knowledge when it is given", () => {
    const counts = tabCounts([item({ kind: "knowledge", weight: 6 }), item({ kind: "task" })], 7);
    expect(counts.knowledge).toBe(7);
    expect(counts.all).toBe(8);
  });

  it("shows all, the tabs that hold something, and the one asked for", () => {
    const counts = tabCounts([item({ kind: "task" }), item({ kind: "exception" })]);
    expect(visibleTabs(counts, "all").map((t) => t.key)).toEqual(["all", "task", "exception"]);
    // A manager-only tab never shows to someone with nothing in it...
    expect(visibleTabs(counts, "all").some((t) => t.key === "rule")).toBe(false);
    // ...unless it is the address they opened.
    expect(visibleTabs(counts, "guide").map((t) => t.key)).toEqual(["all", "task", "exception", "guide"]);
  });

  it("keeps a tab it is asked to keep at zero: ידע מהחילוץ for a manager while a pause is active (17.11.2026)", () => {
    const counts = tabCounts([item({ kind: "task" })], 0);
    expect(visibleTabs(counts, "all").some((t) => t.key === "knowledge")).toBe(false);
    const kept = visibleTabs(counts, "all", ["knowledge"]);
    expect(kept.find((t) => t.key === "knowledge")).toMatchObject({ count: 0 });
    // A pause is not a decision: the totals stay as they were.
    expect(counts.all).toBe(1);
    expect(counts.knowledge).toBe(0);
  });

  it("filters by client, and keeps rows that belong to no client out of a client's view", () => {
    const rows = [item({ clientId: "c1" }), item({ clientId: "c2" }), item({ kind: "guide", clientId: null })];
    expect(forClient(rows, "c2")).toHaveLength(1);
    expect(forClient(rows, null)).toHaveLength(3);
  });

  it("reads the tab and the client from the address, with client as an alias", () => {
    expect(parseApprovalsParams({ tab: "rule", clientId: "c1" })).toEqual({ tab: "rule", clientId: "c1" });
    expect(parseApprovalsParams({ tab: "nonsense", client: "c2" })).toEqual({ tab: "all", clientId: "c2" });
    expect(parseApprovalsParams({})).toEqual({ tab: "all", clientId: null });
    expect(parseApprovalsParams({ tab: "questions" })).toEqual({ tab: "all", clientId: null });
  });

  it("sends the old addresses of the questions to the client's page", () => {
    // "לבדיקה" until 22.10.2026, "שאלות ללקוח" until 1.11.2026.
    expect(questionsRedirect({ tab: "review" })).toBe("/app/approvals");
    expect(questionsRedirect({ tab: "questions", clientId: "c1", scope: "all" })).toBe("/app/clients/c1?tab=file#client-questions");
    expect(questionsRedirect({ tab: "questions", client: "c2" })).toBe("/app/clients/c2?tab=file#client-questions");
    expect(questionsRedirect({ tab: "rule", clientId: "c1" })).toBeNull();
    expect(questionsRedirect({})).toBeNull();
  });

  it("writes the address back", () => {
    expect(approvalsHref("all", null)).toBe("/app/approvals");
    expect(approvalsHref("knowledge", "c1")).toBe("/app/approvals?tab=knowledge&clientId=c1");
    expect(approvalsHref("all", "c1")).toBe("/app/approvals?clientId=c1");
  });

  it("says how long it waited", () => {
    const now = at("2026-10-20");
    expect(waitedLabel(at("2026-10-20"), now)).toBe("מהיום");
    expect(waitedLabel(at("2026-10-19"), now)).toBe("מאתמול");
    expect(waitedLabel(at("2026-10-15"), now)).toBe("כבר 5 ימים");
  });

  it("writes the morning email's line, or none", () => {
    expect(approvalsLine(0)).toBeNull();
    expect(approvalsLine(1)).toBe("דבר אחד מחכה לאישור שלך.");
    expect(approvalsLine(12)).toBe("12 דברים מחכים לאישור שלך.");
  });

  it("groups the confirmed rules of a client for approving together, two or more", () => {
    const rows = [
      item({ id: "a", clientId: "c1" }),
      item({ id: "b", clientId: "c1" }),
      item({ id: "c", clientId: "c1", actions: { approve: null, reject: null } }),
      item({ id: "d", clientId: "c2", clientName: "RIMED" }),
      item({ id: "e", kind: "task", clientId: "c2" }),
    ];
    expect(bulkRuleGroups(rows)).toEqual([{ clientId: "c1", clientName: "NUX", ids: ["a", "b"] }]);
  });
});

// 22.10.2026: other people's meetings wait on them, not on every manager.
// 27.12.2026: also on whoever is assigned to the client, and a batch the
// system account sent counts as sent by nobody.
describe("knowledgeBatchIsMine and onlyMine", () => {
  const employee = (id: string, assigned = false) => ({ id, manager: false, assigned });
  const manager = (id: string, assigned = false) => ({ id, manager: true, assigned });

  it("is the sender's and the account manager's", () => {
    expect(knowledgeBatchIsMine({ createdById: "hadas", accountManagerId: "anna" }, employee("hadas"))).toBe(true);
    expect(knowledgeBatchIsMine({ createdById: "hadas", accountManagerId: "anna" }, employee("anna"))).toBe(true);
    expect(knowledgeBatchIsMine({ createdById: "hadas", accountManagerId: "anna" }, manager("ariel"))).toBe(false);
  });

  it("is an assigned employee's, not an unassigned one's", () => {
    expect(knowledgeBatchIsMine({ createdById: "hadas", accountManagerId: "anna" }, employee("maor", true))).toBe(true);
    expect(knowledgeBatchIsMine({ createdById: "hadas", accountManagerId: "anna" }, employee("maor", false))).toBe(false);
    expect(knowledgeBatchIsMine({ createdById: null, accountManagerId: null }, employee("maor", false))).toBe(false);
  });

  it("is a manager's only through an explicit assignment, not because they see every client", () => {
    expect(knowledgeBatchIsMine({ createdById: "hadas", accountManagerId: null }, manager("ariel"))).toBe(false);
    expect(knowledgeBatchIsMine({ createdById: "hadas", accountManagerId: null }, manager("ariel", true))).toBe(true);
  });

  it("waits on the managers only when nobody sent it and nobody manages the client", () => {
    expect(knowledgeBatchIsMine({ createdById: null, accountManagerId: null }, manager("ariel"))).toBe(true);
    expect(knowledgeBatchIsMine({ createdById: null, accountManagerId: null }, employee("noa"))).toBe(false);
    expect(knowledgeBatchIsMine({ createdById: null, accountManagerId: "anna" }, manager("ariel"))).toBe(false);
  });

  it("treats a batch the system account sent as sent by nobody", () => {
    const fromOps = { createdById: "ops", bySystem: true };
    // No account manager: the managers, and whoever is assigned.
    expect(knowledgeBatchIsMine({ ...fromOps, accountManagerId: null }, manager("ariel"))).toBe(true);
    expect(knowledgeBatchIsMine({ ...fromOps, accountManagerId: null }, employee("maor", true))).toBe(true);
    expect(knowledgeBatchIsMine({ ...fromOps, accountManagerId: null }, employee("noa"))).toBe(false);
    // With one: the account manager and whoever is assigned, not every manager.
    expect(knowledgeBatchIsMine({ ...fromOps, accountManagerId: "anna" }, employee("anna"))).toBe(true);
    expect(knowledgeBatchIsMine({ ...fromOps, accountManagerId: "anna" }, employee("maor", true))).toBe(true);
    expect(knowledgeBatchIsMine({ ...fromOps, accountManagerId: "anna" }, manager("ariel"))).toBe(false);
    // The same batch, sent by a person who happens to be that id, is theirs.
    expect(knowledgeBatchIsMine({ createdById: "ops", accountManagerId: "anna" }, manager("ops"))).toBe(true);
    expect(knowledgeBatchSender(fromOps)).toBeNull();
    expect(knowledgeBatchSender({ createdById: "hadas" })).toBe("hadas");
  });

  it("keeps everything that is not someone else's meeting", () => {
    const rows = [{ id: "a" }, { id: "b", mine: true }, { id: "c", mine: false }];
    expect(onlyMine(rows).map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("counts the internal file's items as decisions, under their own tab", () => {
    const counts = tabCounts([{ kind: "internal", weight: 4 } as never, { kind: "rule" } as never], 0);
    expect(counts.internal).toBe(4);
    expect(counts.all).toBe(5);
    expect(APPROVAL_TABS.some((t) => t.key === "internal")).toBe(true);
  });
});
