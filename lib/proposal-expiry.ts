// 12.12.2026, stage 2 of the extraction quality plan: a task proposal
// nobody decided within two weeks expires.
//
// A task proposal is about work to do now. One that waited two weeks was
// done in the meantime, dropped, or opened by hand, and approving it then
// opens a task for work that is no longer there (on 12.12.2026, about 12 of
// the 94 pending task proposals were older than 14 days). So the proposal-expiry
// cron closes it as EXPIRED: it leaves the approvals screen and
// list_approvals, and it is not a rejection. The extraction was not wrong
// that it was said; nobody decided in time. No quality measure and no
// auto-apply count reads it as one.
//
// Only tasks: a fact, a contact or a rule stays true after two weeks, and
// waits for a person however long it takes.
//
// Pure: the cron (lib/app-domain/proposal-expiry.ts) and the tests read
// the same cutoff.

export const TASK_PROPOSAL_TTL_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/// Pending task proposals that arrived before this have expired.
export function taskProposalExpiryCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - TASK_PROPOSAL_TTL_DAYS * DAY_MS);
}

/// Whether a proposal is one the cron closes now: a pending task proposal
/// older than TASK_PROPOSAL_TTL_DAYS. Exactly 14 days old is not yet.
export function isExpiredTaskProposal(p: { target: string; state: string; createdAt: Date }, now: Date = new Date()): boolean {
  return p.target === "TASK" && p.state === "PENDING" && p.createdAt.getTime() < taskProposalExpiryCutoff(now).getTime();
}

/// What a person, or Claude through decide_knowledge_proposals, is told
/// when deciding a proposal that expired. Also the Hebrew of
/// domainErrors.knowledgeProposals.expired.
export const EXPIRED_PROPOSAL_MESSAGE = `ההצעה פגה: היא חיכתה יותר מ-${TASK_PROPOSAL_TTL_DAYS} ימים בלי החלטה ונסגרה. אם העבודה עדיין נדרשת, פותחים משימה רגילה.`;
