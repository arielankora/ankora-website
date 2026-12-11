import "server-only";
import { prisma } from "@/lib/prisma";
import { UnipileMailError, listEmailsMeta, listEmailsNext, type RawEmail } from "@/lib/client-mailbox/unipile-mail";
import { recordEmail, type RecordResult } from "./channels";

// The morning catch-up of mailbox scanning (6.12.2026, system issue
// "unipile webhook: mailbox scan").
//
// An email is recorded when Unipile's webhook announces it, once. On 3.12
// Unipile did not answer that one read, and the email was never recorded:
// a thread with a client missing from its file, and possibly a reply a task
// waited for that did not end the wait. #698 tries the read once more, a
// second later; an outage of minutes still lost the email.
//
// Every morning, before the reminders of tasks that wait for a reply
// (app/api/cron/mail-waits/route.ts), each mailbox that scans is read for
// the last day, and what the webhook did not record goes through the same
// path the webhook takes (recordEmail), with the same rules: the team
// writing to itself, automatic email and "לא לקרוא" are not recorded.
//
// What counts as already recorded: an email whose thread is recorded with
// a last email at its time or later. The thread does not keep every email's
// id, and recording an email twice counts it twice, so an email older than
// the thread's last one is left alone even if the webhook missed it (the
// thread is in the file; only its count is one short). An email of a thread
// that is not recorded is decided again, which records nothing for an email
// that is not with a client, as the webhook decided.

/// A day and two hours: the run is daily, and a little overlap covers a
/// run that started late.
export const CATCH_UP_WINDOW_MS = 26 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
/// 500 emails a mailbox a morning; a mailbox with more is read up to that.
const MAX_PAGES = 5;
export const CATCH_UP_BUDGET_MS = 120_000;

export type CatchUpSummary = {
  mailboxes: number;
  read: number;
  recorded: number;
  updated: number;
  skipped: number;
  disconnected: number;
  failed: number;
  cutShort: boolean;
};

/// The emails to decide again, oldest first: an id, a thread, a time.
export function emailsToDecide(
  emails: RawEmail[],
  threads: Map<string, { lastEmailId: string; lastEmailAt: Date }>,
): { id: string; email: Record<string, unknown> }[] {
  const out: { id: string; at: number; email: Record<string, unknown> }[] = [];
  for (const e of emails) {
    const id = typeof e.id === "string" && e.id ? e.id : null;
    const thread = typeof e.thread_id === "string" && e.thread_id ? e.thread_id : null;
    const at = typeof e.date === "string" ? Date.parse(e.date) : NaN;
    if (!id || !thread || Number.isNaN(at)) continue;
    const known = threads.get(thread);
    if (known && (known.lastEmailId === id || known.lastEmailAt.getTime() >= at)) continue;
    out.push({ id, at, email: e as Record<string, unknown> });
  }
  return out.sort((a, b) => a.at - b.at).map(({ id, email }) => ({ id, email }));
}

/// A mailbox Unipile no longer reads (disconnected, removed): its owner is
/// already told (lib/mail-scan/disconnect.ts), so it is no failure here.
function isDisconnected(err: unknown): boolean {
  return err instanceof UnipileMailError && (err.status === 401 || err.status === 403 || err.status === 404);
}

/// Why a mailbox failed, without its address or id: the error's code and the
/// HTTP status Unipile answered (8.12.2026: the first morning failed for 2 of
/// 12 mailboxes, and the log said only "UnipileMailError").
export function failureReason(err: unknown): string {
  if (err instanceof UnipileMailError) return err.status ? `${err.code} ${err.status}` : err.code;
  return err instanceof Error ? err.name : "error";
}

export async function catchUpMailScan(opts: { now?: Date; budgetMs?: number } = {}): Promise<CatchUpSummary> {
  const now = opts.now ?? new Date();
  const deadline = Date.now() + (opts.budgetMs ?? CATCH_UP_BUDGET_MS);
  const channels = await prisma.mailChannel.findMany({ where: { scanEnabled: true }, include: { blocks: true }, orderBy: { createdAt: "asc" } });
  const reasons: string[] = [];
  const summary: CatchUpSummary = { mailboxes: channels.length, read: 0, recorded: 0, updated: 0, skipped: 0, disconnected: 0, failed: 0, cutShort: false };
  const count = (result: RecordResult) => {
    if (result === "recorded") summary.recorded++;
    else if (result === "updated") summary.updated++;
    else summary.skipped++;
  };

  for (const channel of channels) {
    if (Date.now() >= deadline) {
      summary.cutShort = true;
      break;
    }
    const since = new Date(Math.max(now.getTime() - CATCH_UP_WINDOW_MS, channel.scanStartedAt?.getTime() ?? 0));
    try {
      const emails: RawEmail[] = [];
      // A page after the first that fails leaves the pages already read to
      // be decided; the mailbox still counts as failed, after them.
      let pageError: unknown = null;
      let cursor: string | null = null;
      for (let p = 0; p < MAX_PAGES; p++) {
        let page;
        try {
          // The next page by its cursor alone (listEmailsNext).
          page = cursor ? await listEmailsNext(channel.accountId, cursor) : await listEmailsMeta(channel.accountId, { after: since.toISOString(), limit: PAGE_SIZE });
        } catch (err) {
          if (!cursor) throw err;
          pageError = err;
          break;
        }
        // Newest first. Should a cursor not keep the day's window, what is
        // older is left out, and the reading stops there.
        const inWindow = page.items.filter((e) => typeof e.date !== "string" || Date.parse(e.date) > since.getTime());
        emails.push(...inWindow);
        if (!page.nextCursor || !page.items.length || inWindow.length < page.items.length) break;
        cursor = page.nextCursor;
      }
      summary.read += emails.length;
      const threadIds = [...new Set(emails.map((e) => e.thread_id).filter((t): t is string => typeof t === "string" && !!t))];
      const rows = threadIds.length
        ? await prisma.mailThread.findMany({
            where: { channelId: channel.id, externalThreadId: { in: threadIds } },
            select: { externalThreadId: true, lastEmailId: true, lastEmailAt: true },
          })
        : [];
      const threads = new Map(rows.map((r) => [r.externalThreadId, r]));
      for (const { id, email } of emailsToDecide(emails, threads)) {
        if (Date.now() >= deadline) {
          summary.cutShort = true;
          break;
        }
        count(await recordEmail(channel, id, email));
      }
      if (pageError) throw pageError;
    } catch (err) {
      if (isDisconnected(err)) {
        summary.disconnected++;
        continue;
      }
      summary.failed++;
      // No address or id in the log: the count is in the summary, and the
      // failure is the step's system issue below (lib/cron-run.ts).
      reasons.push(failureReason(err));
      console.warn("mail scan catch-up: a mailbox failed", reasons[reasons.length - 1]);
    }
  }
  console.log(`mail scan catch-up ${JSON.stringify(summary)}`);
  // A mailbox that failed is a failed step (a system issue), after the
  // others were read.
  if (summary.failed > 0) {
    throw new Error(`mail scan catch-up: ${summary.failed} of ${summary.mailboxes} mailboxes failed (${reasons.join(", ")})`);
  }
  return summary;
}
