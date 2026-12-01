// Who wrote the source of a proposal about a contact (1.12.2026, Ariel's
// open question after PR #661): since 28.11.2026 a HIGH update of a
// contact enters the file on its own, whoever wrote it. Before deciding
// whether an update written by someone else (Nadav writing Dana's new
// role) should keep entering, the proposals are measured: was the source
// written by the contact it is about, or by someone else?
//
// Measurement only: nothing here changes a tier. Stored on the proposal as
// `selfReported` when it arrives, and read by get_proposal_stats.
//
// Pure, unit tested (tests/unit/proposal-author.test.ts).

import { normalizeEmail, normalizePhone } from "@/lib/contact-normalize";

/// Who wrote the source, as far as Ankora knows: the senders of an email
/// thread of a scanned mailbox, or the other side of a 1:1 WhatsApp chat
/// or a recorded call, by phone. Null when the source says nothing about
/// it (a meeting, a document, a Gmail thread, a person who told us, a
/// WhatsApp group, an email thread from before senders were kept). Empty
/// lists are known too: only Ankora's own side wrote (a WhatsApp stretch
/// with no message from the other side).
export type SourceAuthors = { emails: readonly string[]; phones: readonly string[] };

export type ContactAddresses = { emails: readonly string[]; phones: readonly string[] };

const emailKey = (e: string) => normalizeEmail(e) ?? e.trim().toLowerCase();
const phoneKey = (p: string) => normalizePhone(p) ?? p.replace(/[^\d+]/g, "");

/// Whether the contact a proposal is about wrote its source:
/// - true: an author's address or phone is one of the contact's in the file;
/// - false: the authors are known and none of them is the contact (another
///   person, or only Ankora's own side wrote);
/// - null: unknown. Not a contact, no targetId, no author information, or
///   the contact is not found.
///
/// A thread is matched as a whole: when the contact wrote any email in it,
/// it is the contact's own, as the "own details" path reads it
/// (lib/mail-scan/own-details.ts).
export function contactSelfReported(
  p: { target: string; targetId: string | null | undefined },
  authors: SourceAuthors | null,
  contact: ContactAddresses | null | undefined,
): boolean | null {
  if (p.target !== "CONTACT" || !p.targetId || !authors || !contact) return null;
  const emails = new Set(authors.emails.map(emailKey).filter(Boolean));
  const phones = new Set(authors.phones.map(phoneKey).filter(Boolean));
  if (contact.emails.some((e) => emails.has(emailKey(e)))) return true;
  if (contact.phones.some((ph) => phones.has(phoneKey(ph)))) return true;
  return false;
}

/// The row code get_proposal_stats and list_approvals give: SELF, OTHER,
/// or null when unknown. A code rather than a boolean, so a short row
/// (lib/mcp/compact-rows.ts, which leaves out false) still tells "someone
/// else" from "unknown".
export type ProposalAuthor = "SELF" | "OTHER";

export function proposalAuthorCode(selfReported: boolean | null | undefined): ProposalAuthor | null {
  if (selfReported === true) return "SELF";
  if (selfReported === false) return "OTHER";
  return null;
}
