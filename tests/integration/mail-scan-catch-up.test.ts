import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@prisma/client";
import { prisma } from "./setup";
import { createTestClient, createTestUser } from "./factories";

// The morning catch-up of mailbox scanning (6.12.2026, system issue
// "unipile webhook: mailbox scan"): an email the webhook did not record,
// because Unipile did not answer, is recorded the next morning by the same
// rules. What is worth holding:
// - a missed email with a client is recorded, and a missed reply ends the
//   task's wait;
// - an email already recorded is not counted twice, and a second morning
//   changes nothing;
// - the team writing to itself, automatic email and a stranger are not
//   recorded, as the webhook decides;
// - the list is read without bodies, from the last day and not before the
//   mailbox started scanning;
// - a disconnected mailbox is no failure; a mailbox that fails is, after the
//   others were read.
// Unipile is stubbed: the requests Ankora makes are part of what is checked.

import { catchUpMailScan, CATCH_UP_WINDOW_MS } from "@/lib/mail-scan/catch-up";
import { recordMailEvent } from "@/lib/mail-scan/channels";

type Seen = { method: string; path: string; query: URLSearchParams };
let seen: Seen[] = [];
let emails: Record<string, Record<string, unknown>[]> = {};
let failing: Record<string, number> = {};
let failingNext: Record<string, number> = {};

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const NOW = new Date("2026-12-06T05:15:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

function email(account: string, id: string, thread: string, from: string, to: string[], date: string, extra: Record<string, unknown> = {}) {
  (emails[account] ??= []).push({ id, thread_id: thread, date, subject: "לא נשמר", body_plain: "", from: [{ email: from }], to: to.map((e) => ({ email: e })), headers: [], ...extra });
}

beforeEach(() => {
  seen = [];
  emails = {};
  failing = {};
  failingNext = {};
  process.env.UNIPILE_API_KEY = "test-key";
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v2/, "");
    seen.push({ method: init?.method ?? "GET", path, query: url.searchParams });
    const list = path.match(/^\/(acc_[\w-]+)\/emails$/);
    if (list) {
      if (failing[list[1]]) return reply(failing[list[1]], {});
      // Pages as Unipile does: the cursor carries the first request's
      // filters, and a cursor sent with filters again is refused (400).
      const cursor = url.searchParams.get("cursor");
      if (cursor && [...url.searchParams.keys()].some((k) => k !== "cursor")) return reply(400, {});
      if (cursor && failingNext[list[1]]) return reply(failingNext[list[1]], {});
      const [after, limit, offset] = cursor ? JSON.parse(cursor) : [url.searchParams.get("after"), Number(url.searchParams.get("limit") ?? 20), 0];
      const items = (emails[list[1]] ?? [])
        .filter((e) => !after || Date.parse(String(e.date)) > Date.parse(after))
        .sort((a, b) => Date.parse(String(b.date)) - Date.parse(String(a.date)));
      const more = offset + limit < items.length;
      return reply(200, { data: items.slice(offset, offset + limit), ...(more ? { next_cursor: JSON.stringify([after, limit, offset + limit]) } : {}) });
    }
    const one = path.match(/^\/(acc_[\w-]+)\/emails\/([\w-]+)$/);
    if (one) {
      const found = (emails[one[1]] ?? []).find((e) => e.id === one[2]);
      return found ? reply(200, found) : reply(404, {});
    }
    return reply(404, {});
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function world() {
  const { user: anna } = await createTestUser({ role: "ANKORA_EMPLOYEE", email: "anna@ankora.co.il" });
  const { user: maor } = await createTestUser({ role: "ANKORA_EMPLOYEE", email: "maor@ankora.co.il" });
  const grantor = await createTestClient({ name: "Grantor" });
  await prisma.clientDomain.create({ data: { clientId: grantor.id, domain: "grantor.co.il", kind: "CLIENT" } });
  return { anna, maor, grantor };
}

async function scanningBox(owner: User, accountId: string, address: string, scanStartedAt = new Date(NOW.getTime() - 30 * 86_400_000)) {
  return prisma.mailChannel.create({ data: { accountId, address, ownerUserId: owner.id, kindChosenAt: scanStartedAt, scanEnabled: true, scanStartedAt } });
}

describe("the morning catch-up of mailbox scanning", () => {
  it("records what the webhook missed, by the webhook's rules, once", async () => {
    const { anna, grantor } = await world();
    const box = await scanningBox(anna, "acc_anna", "anna@ankora.co.il");
    // The webhook recorded this one.
    email("acc_anna", "e_seen", "t_seen", "nadav@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(10));
    expect(await recordMailEvent("acc_anna", "e_seen")).toBe("recorded");
    seen = [];
    // These the webhook missed.
    email("acc_anna", "e_missed", "t_new", "nadav@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(5));
    email("acc_anna", "e_later", "t_seen", "anna@ankora.co.il", ["nadav@grantor.co.il"], hoursAgo(3));
    email("acc_anna", "e_team", "t_team", "maor@ankora.co.il", ["anna@ankora.co.il"], hoursAgo(4));
    email("acc_anna", "e_news", "t_news", "news@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(4), {
      headers: [{ name: "List-Unsubscribe", value: "<mailto:u@grantor.co.il>" }],
    });
    email("acc_anna", "e_stranger", "t_stranger", "someone@shop.com", ["anna@ankora.co.il"], hoursAgo(2));

    const first = await catchUpMailScan({ now: NOW });
    expect(first).toMatchObject({ mailboxes: 1, read: 6, recorded: 1, updated: 1, failed: 0, disconnected: 0, cutShort: false });
    const threads = await prisma.mailThread.findMany({ where: { channelId: box.id }, orderBy: { externalThreadId: "asc" } });
    expect(threads.map((t) => t.externalThreadId)).toEqual(["t_new", "t_seen"]);
    expect(threads[0]).toMatchObject({ clientIds: [grantor.id], lastEmailId: "e_missed", emailCount: 1 });
    expect(threads[1]).toMatchObject({ lastEmailId: "e_later", emailCount: 2, lastSentTo: ["nadav@grantor.co.il"] });
    expect(JSON.stringify(threads)).not.toContain("לא נשמר");

    // The list is read without bodies, from the last day; no email is read one by one.
    const reads = seen.filter((s) => s.path === "/acc_anna/emails");
    expect(reads).toHaveLength(1);
    expect(reads[0].query.get("meta_only")).toBe("true");
    expect(reads[0].query.get("after")).toBe(new Date(NOW.getTime() - CATCH_UP_WINDOW_MS).toISOString());
    expect(seen.some((s) => /^\/acc_anna\/emails\/./.test(s.path))).toBe(false);

    // A second morning changes nothing.
    const second = await catchUpMailScan({ now: NOW });
    expect(second).toMatchObject({ recorded: 0, updated: 0 });
    const again = await prisma.mailThread.findMany({ where: { channelId: box.id }, orderBy: { externalThreadId: "asc" } });
    expect(again.map((t) => t.emailCount)).toEqual([1, 2]);
  });

  it("ends a task's wait on a reply the webhook missed", async () => {
    const { anna, maor, grantor } = await world();
    const box = await scanningBox(anna, "acc_anna", "anna@ankora.co.il");
    email("acc_anna", "e1", "t_quote", "anna@ankora.co.il", ["nadav@grantor.co.il"], hoursAgo(30));
    await recordMailEvent("acc_anna", "e1");
    const task = await prisma.task.create({ data: { clientId: grantor.id, title: "לקבל אישור", assignedToId: maor.id, blockedOn: "CLIENT" } });
    const thread = await prisma.mailThread.findFirstOrThrow({ where: { channelId: box.id } });
    await prisma.taskMailWait.create({
      data: { taskId: task.id, threadId: thread.id, channelId: box.id, externalThreadId: "t_quote", sentTo: ["nadav@grantor.co.il"], sentAt: thread.lastEmailAt, lastEmailId: "e1", createdById: anna.id },
    });
    email("acc_anna", "e2", "t_quote", "nadav@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(6));

    await catchUpMailScan({ now: NOW });
    expect(await prisma.taskMailWait.findFirstOrThrow()).toMatchObject({ endedHow: "REPLY", replyFrom: "nadav@grantor.co.il" });
  });

  it("reads nothing from before the mailbox started scanning", async () => {
    const { anna } = await world();
    const started = new Date(NOW.getTime() - 2 * 3600_000);
    await scanningBox(anna, "acc_anna", "anna@ankora.co.il", started);
    email("acc_anna", "e_before", "t_before", "nadav@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(5));

    expect(await catchUpMailScan({ now: NOW })).toMatchObject({ read: 0, recorded: 0 });
    expect(seen.find((s) => s.path === "/acc_anna/emails")!.query.get("after")).toBe(started.toISOString());
    expect(await prisma.mailThread.count()).toBe(0);
  });

  it("passes over a disconnected mailbox, and fails for one that errs only after reading the others", async () => {
    const { anna, maor } = await world();
    await scanningBox(anna, "acc_gone", "anna@ankora.co.il");
    await scanningBox(maor, "acc_broken", "maor.client@grantor.co.il");
    const ok = await scanningBox(maor, "acc_maor", "maor@ankora.co.il");
    failing.acc_gone = 401;
    email("acc_maor", "e1", "t1", "nadav@grantor.co.il", ["maor@ankora.co.il"], hoursAgo(1));

    failing.acc_broken = 500;
    await expect(catchUpMailScan({ now: NOW })).rejects.toThrow("1 of 3 mailboxes failed (connections.mailbox.status 500)");
    expect(await prisma.mailThread.count({ where: { channelId: ok.id } })).toBe(1);

    delete failing.acc_broken;
    expect(await catchUpMailScan({ now: NOW })).toMatchObject({ mailboxes: 3, disconnected: 1, failed: 0, recorded: 0 });
  });

  it("reads a busy mailbox past its first page, by the cursor alone", async () => {
    // 9.12.2026: the two mailboxes with more than a page a day failed three
    // mornings running, when the cursor went out with the filters again.
    const { anna, grantor } = await world();
    const box = await scanningBox(anna, "acc_anna", "anna@ankora.co.il");
    for (let i = 0; i < 130; i++) email("acc_anna", `e${i}`, `t${i}`, "nadav@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(1 + i * 0.1));

    expect(await catchUpMailScan({ now: NOW })).toMatchObject({ read: 130, recorded: 130, failed: 0 });
    expect(await prisma.mailThread.count({ where: { channelId: box.id, clientIds: { has: grantor.id } } })).toBe(130);
    const reads = seen.filter((s) => s.path === "/acc_anna/emails");
    expect(reads).toHaveLength(2);
    expect([...reads[1].query.keys()]).toEqual(["cursor"]);
  });

  it("decides the pages it read when a later page fails, and still says the mailbox failed", async () => {
    const { anna } = await world();
    const box = await scanningBox(anna, "acc_anna", "anna@ankora.co.il");
    for (let i = 0; i < 130; i++) email("acc_anna", `e${i}`, `t${i}`, "nadav@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(1 + i * 0.1));
    failingNext.acc_anna = 500;

    await expect(catchUpMailScan({ now: NOW })).rejects.toThrow("1 of 1 mailboxes failed (connections.mailbox.status 500)");
    // The first page, the newest hundred, was recorded.
    expect(await prisma.mailThread.count({ where: { channelId: box.id } })).toBe(100);
  });

  it("stops when its time is up, and says so", async () => {
    const { anna } = await world();
    await scanningBox(anna, "acc_anna", "anna@ankora.co.il");
    email("acc_anna", "e1", "t1", "nadav@grantor.co.il", ["anna@ankora.co.il"], hoursAgo(1));
    expect(await catchUpMailScan({ now: NOW, budgetMs: 0 })).toMatchObject({ cutShort: true, read: 0, recorded: 0 });
  });

  it("leaves a mailbox that does not scan alone", async () => {
    const { anna } = await world();
    await prisma.mailChannel.create({ data: { accountId: "acc_off", address: "anna@ankora.co.il", ownerUserId: anna.id, kindChosenAt: new Date(), scanEnabled: false } });
    expect(await catchUpMailScan({ now: NOW })).toMatchObject({ mailboxes: 0 });
    expect(seen).toEqual([]);
  });
});
