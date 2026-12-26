import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma, User, SourceKind, SourceRestriction, SourceWeight, TaskPriority } from "@prisma/client";
import { assertCan, canManageClients } from "@/lib/app-auth/permissions";
import { recordAudit } from "@/lib/app-auth/audit";
import { DomainError, type DomainErrorValues } from "@/lib/domain-error";
import { listAccessibleClients } from "@/lib/app-domain/clients";
import { findSecrets } from "@/lib/secret-scan";
import { paramsProblem, readParams } from "@/lib/policy-params";
import type { PolicyKindLike } from "@/lib/client-policies";
import { normalizeDomain, normalizeEmail } from "@/lib/contact-normalize";
import { defaultWeight, readSourceRefs, sourceCode, type SourceRef } from "@/lib/knowledge-sources";
import {
  PAYLOADS,
  normalizeForMatch,
  missingSystems,
  type MissingSystem,
  payloadText,
  proposalHeadline,
  proposalProblems,
  PROBLEM_CODES,
  suggestedFix,
  type ProposalActionLike,
  type ProposalFlag,
  type ProposalTargetLike,
  approvalTier,
  bulkApproveBlocker,
  proposalReviewLevel,
  revertBlockerOf,
  bulkApproveBlockerCode,
  taskBlockerCode,
  taskTitleProblemCode,
  MAX_BULK,
  missingRequired,
  resolveKnowledgeStatus,
  CONFIDENCE_LEVELS,
  type ConfidenceLike,
  firefliesLink,
  taskBlocker,
  taskFromProposal,
  TASK_TITLE_MAX,
  actionTitle,
  defaultTaskDue,
  isQuestionTitle,
  taskTitleProblem, TARGET_LABELS,
} from "@/lib/knowledge-proposals";
import { localDateKey } from "@/lib/timezone";
import { processProposalFlagMessage, processProposalMode, type ProcessProposalMode } from "@/lib/procedure-approval";
import { summarizeProposalEdit } from "@/lib/proposal-edits";
import { addClientDomain, addClientSource, assertClientAccess } from "@/lib/app-domain/client-sources";
import { addClientEntity, removeClientEntity } from "@/lib/app-domain/client-entities";
import { NarrativeConflictError, saveNarrative } from "@/lib/app-domain/client-narratives";
import { addProcess, approveProcedureAlongside, linkProcessDates, saveProcessVersion, type ProcedureAlongside } from "@/lib/app-domain/processes";
import { addClientContact, addClientOrganization, removeClientContact, removeClientOrganization } from "@/lib/app-domain/client-contacts";
import { addClientFact, addClientFactSources, answerClientQuestion, recordContradiction, removeClientFact, supersedeClientFact } from "@/lib/app-domain/client-facts";
import { FACT_KIND_LABELS, isQuestion, type FactKindLike } from "@/lib/client-facts";
import { addSystemAccess } from "@/lib/app-domain/system-map";
import { addRequestType } from "@/lib/app-domain/request-types";
import { addClientPolicy } from "@/lib/app-domain/client-policies";
import { createTask, OPEN_STATUSES } from "@/lib/app-domain/tasks";
import { pickCategoryForTask } from "@/lib/app-domain/auto-category";
import { createImportantDate } from "@/lib/app-domain/important-dates";
import { duplicateFlag, findExisting, keepsSources, withLiveDuplicate, type ExistingItem } from "@/lib/app-domain/proposal-existing";
import { dateProposalKey, dateSchedule } from "@/lib/date-proposals";
import { entityByName, resolveLinks, withoutLinkNames } from "@/lib/app-domain/proposal-links";
import { applyContradiction, applyUpdate, currentFields, currentItem, isUpdatable } from "@/lib/app-domain/proposal-updates";
import { planCreateUndo, planUndo } from "@/lib/app-domain/proposal-revert";
import { noChangeReason, proposalChanges, type ProposalChange } from "@/lib/proposal-changes";
import { isInternalClient } from "@/lib/app-domain/internal-client-id";
import { assertCanApproveForClient, canApproveForClient, notifyRuleApprovers, ruleApproversFor } from "@/lib/app-domain/rule-approvals";
import { datesInFile, isNamedTarget, listsOf, nameFieldOf, namesInFile } from "@/lib/app-domain/name-duplicates";
import { findDateMatches, findNameMatches, nameTokens } from "@/lib/name-match";
import { parentNotFoundNote, pickParentEntity } from "@/lib/entity-parent";
import { autoApplySetting, evaluateAutoPauses, noteEmailAutoApply } from "@/lib/app-domain/auto-apply";
import { isOwnDetailsUpdate } from "@/lib/mail-scan/own-details";
import { contactSelfReported, type SourceAuthors } from "@/lib/proposal-author";
import { parseWhatsappRef } from "@/lib/comms/extraction-refs";
import { autoPauseKey } from "@/lib/knowledge-review-filters";
import { EXPIRED_PROPOSAL_MESSAGE } from "@/lib/proposal-expiry";
import { findTaskTitleMatches } from "@/lib/task-title-match";
import { loadQualityRows } from "@/lib/app-domain/extraction-quality";
import { automaticCellKeys } from "@/lib/app-domain/auto-cells";
import { overallQuality } from "@/lib/proposal-quality";
import { aiSeesItem, itemGuards, markedSensitive, seesItem, withItemSensitivity, withoutHiddenMatches } from "@/lib/app-domain/item-guard";

// Org brain, phase 2: proposals to the client file
// (claude/org-brain-spec-2026-10-12.md, 4, 5.1, 5.2; decisions 1 and 3).
//
// Claude reads a meeting or a document and proposes; a person approves on
// the screen. Three things are decided here, in code, and not left to the
// prompt (decision 3):
//
// 1. **Every proposal has a source** in the client's register. A batch
//    names its source once: an existing code, or a new one that is
//    registered on arrival (found again by its recording, so the same
//    meeting is never two sources).
// 2. **A secret never enters.** An item with a password, a key or a card
//    number in any of its fields is dropped before it is stored, and the
//    person who sent it gets a task to have the secret changed. What is
//    kept about it is the fact that it happened, not the secret.
// 3. **A topics-only source gives topics only.** A proposal that quotes it
//    is dropped.
//
// Approving does not write anything itself: it calls the same functions
// the screens call, as the person approving, so every rule of the file
// applies to an approved proposal exactly as to a typed item. There is no
// way to approve through MCP (spec 8).
//
// 3.11.2026, the approval tiers: the one exception is a proposal in the
// AUTO tier (approvalTier) sent by Claude, which the server approves on
// arrival through the same approveProposal, as the person who sent it
// (autoApplyBatch). lib/auto-apply.ts holds the rules that keep it safe.

export type ProposalItemInput = {
  target: ProposalTargetLike;
  action?: ProposalActionLike;
  /// For SUPERSEDE and CONTRADICT: the existing fact's id.
  targetId?: string | null;
  payload: Record<string, unknown>;
  /// The minute in the recording, "08:13".
  at?: string | null;
  /// Other sources in the register that say the same, "S3".
  alsoSources?: string[];
  reason?: string | null;
  quote?: string | null;
  /// How sure Claude is: HIGH, MEDIUM or LOW (spec 5.2).
  confidence?: string | null;
  /// CONFIRMED, UNCERTAIN or MISSING (31.10.2026): the same as
  /// `payload.knowledgeStatus`. Without either, it comes from `confidence`.
  status?: string | null;
};

export type BatchSourceInput =
  | { code: string }
  | {
      kind: SourceKind;
      title: string;
      occurredAt?: Date | null;
      participants?: string[];
      externalIds?: string[];
      restriction?: SourceRestriction;
      /// An Ankora document that writes down what the client said
      /// (21.10.2026): registered with the primary weight.
      weight?: SourceWeight;
      /// A WhatsApp stretch or a recorded call (14.11.2026).
      externalSystem?: "WHATSAPP" | "CALL";
    };

export type ProposeInput = {
  clientId: string;
  source: BatchSourceInput;
  note?: string | null;
  via?: "MCP" | "SCREEN";
  items: ProposalItemInput[];
};

export type ProposeResult = {
  batchId: string | null;
  /// Null when the source was new and nothing was kept: it is not
  /// registered (31.10.2026).
  sourceCode: string | null;
  proposed: number;
  dropped: { index: number; reason: string }[];
  secretTaskId: string | null;
  /// Items whose name may be one already in the file: send them again as
  /// SUPERSEDE with that targetId, or the reviewer adds them to it.
  possibleMatches: { index: number; target: string; name: string; existing: { id: string; name: string }[] }[];
  /// 3.11.2026: proposals the server approved on arrival (the AUTO tier):
  /// they are in the file already.
  autoApplied: AutoAppliedItem[];
  /// Items the review screen will not approve as sent (a proposed rule
  /// without its interim rule, an automated step without its check...):
  /// what is missing and the wording it suggests. Next time, send it
  /// complete (3.11.2026).
  /// Every note the card shows as blocking, or as holding the procedure
  /// back (proposalProblems), in the card's own words, with why it matters.
  incomplete: { index: number; missing: string; why: string | null; suggested: string | null }[];
  /// 20.11.2026 (Ariel: knowledge should flow, and a person should not
  /// complete what Claude can): with `returnIncomplete`, an item the review
  /// screen would hold back (a blocking note of proposalProblems) with no
  /// suggested wording is not kept. It comes back here, in the card's
  /// words, to be sent again complete. Nothing of it is stored.
  returned: { index: number; missing: string; why: string | null; suggested: string | null }[];
  /// With `returnIncomplete`, a hold the card has a suggested wording for
  /// is completed with it on arrival, as "להשלים בנוסח המוצע" would: what
  /// was missing and what was written.
  filled: { index: number; missing: string; filledWith: string }[];
  /// 5.11.2026: systems a process in the batch names that are not in the
  /// client's system map and not proposed in the batch, with look-alikes
  /// from the map. Send them as SYSTEM, or use the name in the map.
  missingSystems: MissingSystem[];
};

export type AutoAppliedItem = { proposalId: string; target: ProposalTargetLike; headline: string; resultId: string | null };

const MAX_ITEMS = 60;

/// Rule R6 (spec 7.2, decision 5): a proposal marked sensitive (medical,
/// political, personal, or whatever the client's data-handling rules call
/// sensitive) is read and decided only by the client's approvers.
export function isSensitive(payload: unknown): boolean {
  return !!payload && typeof payload === "object" && (payload as Record<string, unknown>).sensitivity === "SENSITIVE";
}

const SENSITIVE_FLAG: ProposalFlag = { code: "R6", message: "מידע רגיש: רק מי שמאשר מידע רגיש אצל הלקוח רואה את הפריט ומחליט עליו." };

export const SENSITIVE_PROPOSED = "knowledge.sensitive_proposed";

/// The batch's source as it is known before anything is written: one
/// already in the register (an existing code, or the source already
/// registered for the same recording), or one still to register.
///
/// 31.10.2026: a new source used to be registered before any item was
/// read, so a batch whose items were all dropped left an empty source
/// behind (RIMED S15 and S16). Now it is registered only when at least
/// one item is kept, together with the batch.
type PlannedSource =
  | { existing: true; id: string; code: string; title: string; weight: string; restriction: string; kind: string }
  | { existing: false; code: string; title: string; weight: string; restriction: string; input: Exclude<BatchSourceInput, { code: string }> };

async function planSource(clientId: string, source: BatchSourceInput): Promise<PlannedSource> {
  if ("code" in source) {
    const found = await prisma.clientSource.findFirst({ where: { clientId, code: source.code.trim().toUpperCase(), deletedAt: null } });
    if (!found) throw new DomainError("knowledgeProposals.sourceNotInRegister", `המקור ${source.code} לא קיים במרשם של הלקוח.`, { code: source.code });
    return { existing: true, ...found };
  }
  const ids = (source.externalIds ?? []).map((i) => i.trim()).filter(Boolean);
  if (ids.length > 0) {
    const existing = await prisma.clientSource.findMany({ where: { clientId, deletedAt: null }, orderBy: { seq: "asc" } });
    const same = existing.find((s) => Array.isArray(s.externalRefs) && (s.externalRefs as { id?: string }[]).some((r) => r?.id && ids.includes(r.id)));
    if (same) return { existing: true, ...same };
  }
  if (!source.title.trim()) throw new DomainError("knowledgeProposals.sourceTitleRequired", "צריך שם למקור.");
  // The code it will most likely get, so a text that cites it is not
  // flagged as citing a code that is not in the register. The real code
  // is set once the source is registered.
  const last = await prisma.clientSource.findFirst({ where: { clientId }, orderBy: { seq: "desc" }, select: { seq: true } });
  return {
    existing: false,
    code: sourceCode((last?.seq ?? 0) + 1),
    title: source.title.trim(),
    weight: source.weight ?? defaultWeight(source.kind),
    restriction: source.restriction ?? "NONE",
    input: { ...source, externalIds: ids },
  };
}

async function registerPlanned(actor: User, clientId: string, planned: PlannedSource): Promise<{ id: string; code: string; created: boolean }> {
  if (planned.existing) return { id: planned.id, code: planned.code, created: false };
  const s = planned.input;
  const created = await addClientSource(actor, {
    clientId,
    kind: s.kind,
    title: s.title,
    occurredAt: s.occurredAt ?? null,
    participants: s.participants,
    externalIds: s.externalIds,
    restriction: s.restriction,
    weight: s.weight,
    externalSystem: s.externalSystem,
  });
  return { id: created.id, code: created.code, created: true };
}

/// What the reviewer should know before approving, found without asking
/// anybody: it is already in the file, or it will not be confirmed.
/// The client's source codes, for R17.
async function registerCodes(clientId: string): Promise<string[]> {
  return (await prisma.clientSource.findMany({ where: { clientId, deletedAt: null }, select: { code: true } })).map((s) => s.code);
}

/// A new version of a fact keeps what the version in force has and it does
/// not say (20.11.2026): a temporary fact its end, a one-off decision its
/// date. Claude rewrote the text of a temporary fact and the card stopped
/// at "מידע זמני צריך תוקף", though the fact had one.
const KEPT_FACT_FIELDS = ["validUntil", "validUntilEvent", "decidedAt"] as const;
export async function withKeptFactFields(p: { target: string; action: string; targetId: string | null }, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (p.target !== "FACT" || p.action !== "SUPERSEDE" || !p.targetId) return payload;
  const missing = KEPT_FACT_FIELDS.filter((k) => payload[k] === undefined || payload[k] === null || payload[k] === "");
  if (missing.length === 0) return payload;
  const live = await currentFactVersion(p.targetId);
  if (!live) return payload;
  const fact = await prisma.clientFact.findUnique({ where: { id: live }, select: { kind: true, validUntil: true, validUntilEvent: true, decidedAt: true } });
  if (!fact || (payload.kind !== undefined && payload.kind !== fact.kind)) return payload;
  const kept: Record<string, unknown> = {};
  for (const k of missing) {
    const v = fact[k];
    if (v instanceof Date) kept[k] = v.toISOString().slice(0, 10);
    else if (typeof v === "string" && v.trim()) kept[k] = v;
  }
  return Object.keys(kept).length ? { ...payload, ...kept } : payload;
}

async function flagsFor(clientId: string, item: ProposalItemInput & { payload: Record<string, unknown> }, sourceWeight: string, codes: string[], sourceTitle?: string | null): Promise<ProposalFlag[]> {
  // What would stop it from entering the file first: the reviewer reads
  // these before anything else.
  const flags: ProposalFlag[] = proposalProblems(item.target, await withKeptFactFields({ target: item.target, action: item.action ?? "CREATE", targetId: item.targetId ?? null }, item.payload), codes, { sourceTitle });
  if (typeof item.payload.ownerName === "string" && item.payload.ownerName.trim() && !(await ownerByName(item.payload.ownerName))) {
    flags.push({ code: "OWNER", message: `אין איש צוות אחד בשם "${item.payload.ownerName.trim()}". הפריט ייכנס בלי בעלים, אלא אם מתקנים את השם.` });
  }
  if (item.target === "TASK" && typeof item.payload.assigneeName === "string" && item.payload.assigneeName.trim() && !(await ownerByName(item.payload.assigneeName))) {
    flags.push({ code: "OWNER", message: `אין איש צוות אחד בשם "${item.payload.assigneeName.trim()}". המשימה תיפתח על מי שמאשר, אלא אם מתקנים את השם.` });
  }
  const unlinked = (await resolveLinks(clientId, item.target, item.payload)).missing;
  if (unlinked.length) {
    flags.push({ code: "LINK", message: `לא נמצא בתיק: ${unlinked.join("; ")}. אם הוא ייכנס לתיק לפני האישור, הוא יקושר. אחרת הפריט ייכנס בלי הקישור הזה.` });
  }
  if (item.target !== "TASK" && item.target !== "DATE" && sourceWeight === "SECONDARY" && (item.payload.knowledgeStatus ?? "CONFIRMED") === "CONFIRMED" && (item.alsoSources ?? []).length === 0) {
    flags.push({ code: "R14", message: "המקור הוא מסמך של אנקורה, ולכן הפריט יישמר כלא ודאי." });
  }
  // The same match the card and the decision ask again later
  // (proposal-existing.ts): an item can enter the file after this.
  const exact = await findExisting(clientId, item.target, item.action ?? "CREATE", item.payload);
  if (exact) flags.push(duplicateFlag(item.target));
  // A name that may be an item already in the file, written otherwise:
  // "איילה" and "איילה מנצור" (lib/name-match.ts). Its own code, so the
  // exact check asked again on the card does not drop it.
  if (item.action === "CREATE" && isNamedTarget(item.target)) {
    const name = String(item.payload[nameFieldOf(item.target)] ?? "").trim();
    for (const m of name ? findNameMatches(name, await namesInFile(clientId, item.target)) : []) {
      if (m.id === exact?.id) continue;
      flags.push({
        code: "SIMILAR",
        match: { id: m.id, name: m.name },
        message: m.kind === "SAME" ? `"${m.name}" כבר בתיק. אפשר להוסיף את ההצעה אליו במקום פריט שני.` : `ייתכן שזה "${m.name}" הקיים. אפשר להוסיף את ההצעה אליו במקום פריט חדש.`,
      });
    }
  }
  // The same date under another title, on the same day: two rows for one
  // birthday (21.10.2026). Not merged: a date is opened and fixed by hand.
  if (item.action === "CREATE" && item.target === "DATE") {
    const title = String(item.payload.title ?? "").trim();
    for (const m of title ? findDateMatches({ name: title, key: dateProposalKey(item.payload) }, await datesInFile(clientId)) : []) {
      if (m.id === exact?.id) continue;
      flags.push({
        code: "SIMILAR",
        match: { id: m.id, name: m.name },
        message: `ייתכן שזה "${m.name}" הקיים: אותו יום, כמעט אותו שם. אם כן, דוחים את ההצעה ומשלימים את המועד הקיים.`,
      });
    }
  }
  if (isSensitive(item.payload)) {
    flags.push(SENSITIVE_FLAG);
  }
  if (item.target === "NARRATIVE") {
    const latest = await prisma.clientNarrative.findFirst({ where: { clientId, kind: item.payload.kind as never }, orderBy: { version: "desc" }, select: { body: true } });
    if (latest && normalizeForMatch(latest.body) === normalizeForMatch(String(item.payload.body ?? ""))) flags.push({ code: "DUPLICATE", message: "זה כבר הטקסט שבתיק." });
    flags.push({ code: "NARRATIVE", message: latest ? "באישור, הטקסט הזה מחליף את הגרסה שבתיק (הקודמת נשמרת בהיסטוריה)." : "באישור, זו הגרסה הראשונה של הטקסט." });
  }
  if (item.target === "PROCESS") {
    flags.push({ code: "PROCESS", message: "באישור, התהליך נכנס כטיוטה. הנוהל רץ רק אחרי שמנהל מאשר אותו במסך התהליכים." });
  }
  if (item.target === "DATE") {
    if (typeof item.payload.responsibleName === "string" && item.payload.responsibleName.trim() && !(await ownerByName(item.payload.responsibleName))) {
      flags.push({ code: "OWNER", message: `אין איש צוות אחד בשם "${item.payload.responsibleName.trim()}". האחראי יהיה מי שמאשר, אלא אם מתקנים את השם.` });
    }
  }
  // 12.12.2026: a task the client may have open already ("אולי כבר
  // קיימת משימה"), with a link to it on the card. Only flags: the
  // reviewer opens it and decides ("כבר טופלה" closes without a second).
  if (item.action === "CREATE" && item.target === "TASK" && typeof item.payload.title === "string" && item.payload.title.trim()) {
    for (const m of findTaskTitleMatches(item.payload.title, await openTasksOf(clientId))) flags.push(taskExistsFlag(m));
  }
  if (item.target === "TASK" && typeof item.payload.title === "string" && isQuestionTitle(item.payload.title)) {
    flags.push({ code: "TASK_TITLE", message: `הכותרת היא שאלה. באישור המשימה תיפתח כ"${actionTitle(item.payload.title)}". אפשר לנסח אחרת בעריכה.` });
  }
  if (item.target === "POLICY") {
    flags.push({ code: "POLICY", message: "באישור, הכלל נכנס לתיק כמוצע. מנהל מאשר אותו בנפרד כדי שייכנס לתוקף." });
  }
  // A new version of another kind is not one (see apply): say what
  // approving it does instead.
  if (item.action === "SUPERSEDE" && item.target === "FACT" && item.targetId) {
    const old = await prisma.clientFact.findUnique({ where: { id: item.targetId }, select: { kind: true, answeredAt: true } });
    if (old && old.kind !== item.payload.kind) {
      flags.push({
        code: "KIND",
        message:
          isQuestion(old.kind) && !old.answeredAt
            ? "הפריט בתיק הוא שאלה פתוחה. באישור, הטקסט הזה נרשם כתשובה שלה והשאלה נסגרת."
            : `הפריט בתיק הוא ${FACT_KIND_LABELS[old.kind]}, וההצעה היא ${FACT_KIND_LABELS[item.payload.kind as FactKindLike] ?? "סוג אחר"}. באישור, היא נכנסת כפריט חדש, והפריט שבתיק נשאר.`,
      });
    }
  }
  // A change to an item is about that item: "already in the file" is the point.
  if (item.action === "SUPERSEDE") return flags.filter((f) => f.code !== "DUPLICATE");
  return flags;
}

/// A client's open tasks, as a task proposal is compared with them. A
/// "בלי AI" task is left out: its title would reach Claude in
/// possibleMatches.
async function openTasksOf(clientId: string): Promise<{ id: string; name: string }[]> {
  const rows = await prisma.task.findMany({
    where: { clientId, deletedAt: null, aiExcluded: false, status: { in: OPEN_STATUSES } },
    select: { id: true, title: true },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return rows.map((t) => ({ id: t.id, name: t.title }));
}

export const TASK_EXISTS = "TASK_EXISTS";

export function taskExistsFlag(m: { id: string; name: string }): ProposalFlag {
  return { code: TASK_EXISTS, match: { id: m.id, name: m.name }, message: `אולי כבר קיימת משימה: "${m.name}". אם היא מכסה את ההצעה, סוגרים ב"כבר טופלה".` };
}

/// `options` is for a batch that waited for a person to pick its client
/// (lib/app-domain/batch-assignment.ts): who sent it, what was dropped
/// before it waited, and each item's index in what was sent.
export async function proposeKnowledge(
  actor: User,
  input: ProposeInput,
  options: { createdById?: string | null; dropped?: ProposeResult["dropped"]; indexes?: number[]; autoApply?: boolean; returnIncomplete?: boolean } = {}
): Promise<ProposeResult> {
  assertCan(actor.role, "time_entry.create_self");
  await assertClientAccess(actor, input.clientId);
  if (input.items.length === 0) throw new DomainError("knowledgeProposals.emptyBatch", "אין פריטים באצווה.");
  if (input.items.length > MAX_ITEMS) throw new DomainError("knowledgeProposals.batchTooLarge", `עד ${MAX_ITEMS} פריטים באצווה. מחלקים לכמה אצוות.`, { max: String(MAX_ITEMS) });

  const source = await planSource(input.clientId, input.source);
  // Ankora's own file: its documents are the client's word (R14 does not
  // lower them there, client-sources.ts loadRegister), so no flag says so.
  const weight = (await isInternalClient(input.clientId)) ? "PRIMARY" : source.weight;
  const codes = [...(await registerCodes(input.clientId)), ...(source.existing ? [] : [source.code])];
  const accountManagerId = (await prisma.client.findUnique({ where: { id: input.clientId }, select: { accountManagerId: true } }))?.accountManagerId ?? null;
  const dropped: ProposeResult["dropped"] = [...(options.dropped ?? [])];
  const accepted: { index: number; item: ProposalItemInput & { action: ProposalActionLike }; payload: Record<string, unknown>; flags: ProposalFlag[] }[] = [];
  const possibleMatches: ProposeResult["possibleMatches"] = [];
  const incomplete: ProposeResult["incomplete"] = [];
  const returned: ProposeResult["returned"] = [];
  const filled: ProposeResult["filled"] = [];

  for (const [i, raw] of input.items.entries()) {
    const index = options.indexes?.[i] ?? i;
    const path = `items[${index}]`;
    const item = { ...raw, action: raw.action ?? "CREATE" };
    // Secrets first, on everything the item carries, before anything else
    // looks at it: a refused item's text is never stored anywhere.
    const secrets = findSecrets([payloadText(item.payload), item.quote, item.reason].filter(Boolean).join("\n"));
    if (secrets.length > 0) {
      dropped.push({ index, reason: `נמצא ${secrets.map((s) => s.label).join(", ")}. הפריט לא נשמר.` });
      continue;
    }
    if (source.restriction === "TOPICS_ONLY" && item.quote?.trim()) {
      dropped.push({ index, reason: "המקור מוגבל לנושאים בלבד, ואסור לצטט ממנו." });
      continue;
    }
    const schema = PAYLOADS[item.target];
    if (!schema) {
      dropped.push({ index, reason: "סוג פריט לא מוכר." });
      continue;
    }
    // Spec 5.2: a reason and a status, or it is not read at all. The
    // status may be sent on the item or in the payload, and without one it
    // comes from the confidence (31.10.2026).
    const status = resolveKnowledgeStatus(item, path);
    if (!status.ok) {
      dropped.push({ index, reason: status.reason });
      continue;
    }
    item.payload = status.payload;
    const missing = missingRequired(item.target, item.payload, item.reason, path);
    if (missing) {
      dropped.push({ index, reason: missing });
      continue;
    }
    // A change to an item already in the file says only what changes.
    // So does a contradiction of one: what was said otherwise.
    const updating = (item.action === "SUPERSEDE" || item.action === "CONTRADICT") && isUpdatable(item.target);
    const parsed = updating ? (schema as unknown as { partial: () => typeof schema }).partial().safeParse(item.payload) : schema.safeParse(item.payload);
    if (!parsed.success) {
      dropped.push({ index, reason: `הפריט לא בנוי נכון: ${parsed.error.issues.map((i) => `${[`${path}.payload`, ...i.path].join(".")} ${i.message}`).join("; ")}` });
      continue;
    }
    if (updating) {
      if (!item.targetId || !(await currentItem(input.clientId, item.target, item.targetId))) {
        dropped.push({ index, reason: "הפריט שההצעה מעדכנת לא נמצא בתיק. targetId הוא המזהה שמופיע בתיק (id: ...)." });
        continue;
      }
      if (item.action === "SUPERSEDE") {
        const unchanged = noChangeReason(parsed.data as Record<string, unknown>, (await currentFields(input.clientId, item.target, item.targetId)) ?? {});
        if (unchanged) {
          dropped.push({ index, reason: unchanged });
          continue;
        }
      }
    } else if (item.action !== "CREATE") {
      if (item.target !== "FACT" || !item.targetId) {
        dropped.push({ index, reason: "עדכון (SUPERSEDE) וסתירה (CONTRADICT) הם של פריט קיים: עובדה, איש קשר, ארגון, מערכת, סוג פנייה, כלל, ישות או תהליך, עם המזהה שלו." });
        continue;
      }
      const fact = await prisma.clientFact.findFirst({ where: { id: item.targetId, clientId: input.clientId, deletedAt: null, knowledgeStatus: { not: "SUPERSEDED" } } });
      if (!fact) {
        dropped.push({ index, reason: "הפריט שההצעה מתייחסת אליו לא נמצא בתיק, או שכבר הוחלף." });
        continue;
      }
      if (item.action === "SUPERSEDE") {
        const unchanged = noChangeReason(parsed.data as Record<string, unknown>, (await currentFields(input.clientId, "FACT", item.targetId)) ?? {});
        if (unchanged) {
          dropped.push({ index, reason: unchanged });
          continue;
        }
      }
    }
    // The batch's source, at the minute, and any other register codes
    // that say the same.
    // A new source's code is set when it is registered, below.
    const refs: SourceRef[] = [item.at ? { code: source.code, at: item.at } : { code: source.code }];
    for (const c of item.alsoSources ?? []) if (/^S\d+$/i.test(c.trim())) refs.push({ code: c.trim().toUpperCase() });
    const payload: Record<string, unknown> = { ...(parsed.data as Record<string, unknown>), sources: refs };
    // An update of a sensitive item is a sensitive proposal, though it
    // says only what changes (lib/app-domain/item-guard.ts).
    if (item.action !== "CREATE" && item.targetId && (await itemGuards([{ target: item.target, id: item.targetId }])).get(item.targetId)?.sensitivity === "SENSITIVE") payload.sensitivity = "SENSITIVE";
    // A free text replaces the whole text: it is written against the
    // version current now, so approving it later never overwrites a
    // change made in between.
    if (item.target === "NARRATIVE") {
      const latest = await prisma.clientNarrative.findFirst({ where: { clientId: input.clientId, kind: payload.kind as never }, orderBy: { version: "desc" }, select: { version: true } });
      payload.baseVersion = latest?.version ?? 0;
    }
    let flags = await flagsFor(input.clientId, { ...item, payload }, weight, codes, source.title);
    // Not on to a person: what would stop the card is completed with its
    // suggested wording, or goes back to whoever sent it
    // (ProposeResult.returned, .filled).
    const blocking = options.returnIncomplete ? flags.filter((f) => f.block && PROBLEM_CODES.includes(f.code)) : [];
    if (blocking.some((f) => !f.fix)) {
      for (const f of blocking) returned.push({ index, missing: f.message, why: f.why ?? null, suggested: f.fix?.label ?? null });
      continue;
    }
    if (blocking.length) {
      Object.assign(payload, ...blocking.map((f) => f.fix!.edits));
      for (const f of blocking) filled.push({ index, missing: f.message, filledWith: f.fix!.label });
      flags = await flagsFor(input.clientId, { ...item, payload }, weight, codes, source.title);
    }
    // possibleMatches goes to Claude: an item it may not read is not named
    // there. The flag stays, so a person still checks.
    const matches = flags.flatMap((f) => (f.match ? [f.match] : []));
    const guards = await itemGuards(matches.map((m) => ({ target: item.target, id: m.id })));
    const existing = matches.filter((m) => aiSeesItem(actor, guards.get(m.id), accountManagerId));
    if (existing.length && isNamedTarget(item.target)) possibleMatches.push({ index, target: item.target, name: String(payload[nameFieldOf(item.target)] ?? ""), existing });
    else if (existing.length && item.target === "DATE") possibleMatches.push({ index, target: item.target, name: String(payload.title ?? ""), existing });
    else if (existing.length && item.target === "TASK") possibleMatches.push({ index, target: item.target, name: String(payload.title ?? ""), existing });
    for (const f of flags) if (PROBLEM_CODES.includes(f.code)) incomplete.push({ index, missing: f.message, why: f.why ?? null, suggested: f.fix?.label ?? null });
    accepted.push({ index, item, payload, flags });
  }

  const unmapped = accepted.some((a) => a.item.target === "PROCESS")
    ? missingSystems(
        accepted.map((a) => ({ index: a.index, target: a.item.target, action: a.item.action, payload: a.payload })),
        (await prisma.systemAccess.findMany({ where: { clientId: input.clientId, deletedAt: null }, select: { id: true, systemName: true } })).map((s) => ({ id: s.id, name: s.systemName }))
      )
    : [];
  // The systems offered as similar go to Claude too.
  const similarGuards = await itemGuards(unmapped.flatMap((m) => m.similar.map((x) => ({ target: "SYSTEM", id: x.id }))));
  for (const m of unmapped) m.similar = m.similar.filter((x) => aiSeesItem(actor, similarGuards.get(x.id), accountManagerId));

  let secretTaskId: string | null = null;
  // A secret dropped before the batch waited for its client already has its task.
  if (dropped.slice(options.dropped?.length ?? 0).some((d) => d.reason.startsWith("נמצא"))) {
    // The secret was said; it has to be changed. The task says where, never what.
    const task = await createTask(actor, {
      clientId: input.clientId,
      title: (source.existing ? `להחליף סוד שנאמר ב-${source.code}: ${source.title}` : `להחליף סוד שנאמר ב: ${source.title}`).slice(0, 200),
      description: "בהצעות מהמקור הזה נמצאו סיסמה, מפתח או מספר כרטיס. הם לא נשמרו בתיק. מי שנחשף להם צריך להחליף אותם, ולשמור את החדשים בכספת.",
      assignedToId: actor.id,
      priority: "HIGH",
    });
    secretTaskId = task.id;
  }

  // Nothing kept: a new source is not registered (31.10.2026).
  if (accepted.length === 0) {
    return { batchId: null, sourceCode: source.existing ? source.code : null, proposed: 0, dropped, secretTaskId, possibleMatches, autoApplied: [], incomplete: [], returned, filled, missingSystems: [] };
  }

  // The source and the batch go in together: a new source is registered
  // only now, and removed again if the batch cannot be written, so the
  // register never keeps a source with nothing from it.
  const registered = await registerPlanned(actor, input.clientId, source);
  if (registered.code !== source.code) {
    for (const a of accepted) {
      a.payload.sources = (a.payload.sources as SourceRef[]).map((r) => (r.code === source.code ? { ...r, code: registered.code } : r));
    }
  }
  // 1.12.2026: whether a contact wrote the source of a proposal about
  // them (lib/proposal-author.ts). Measured only, for get_proposal_stats.
  const selfReported = await selfReportedByIndex(registered.id, accepted.map(({ item }) => ({ target: item.target, targetId: item.targetId ?? null })));
  // 12.12.2026 (lib/proposal-quality.ts): what was true on arrival, kept
  // because the rules that compute it change: the review level the card
  // reads, the tier it put the proposal in, and the guide version in force.
  const sourceForLevel = { kind: source.existing ? source.kind : source.input.kind, restriction: source.restriction };
  // The latest approved version, as currentGuide reads it (without its body).
  const guideVersion = (await prisma.extractionGuide.findFirst({ where: { state: "APPROVED" }, orderBy: { version: "desc" }, select: { version: true } }))?.version ?? null;
  // Stage 3 (lib/auto-cells.ts): the tier with the cells moved to automatic.
  const promoted = await automaticCellKeys();
  const snapshot = accepted.map(({ item, payload, flags }) => {
    const confidence = CONFIDENCE_LEVELS.includes(item.confidence as ConfidenceLike) ? (item.confidence as string) : null;
    const level = proposalReviewLevel({ confidence, flags, payload }, sourceForLevel);
    return { reviewLevel: level, tierAtCreation: approvalTier({ target: item.target, action: item.action, flags, payload, level, autoCells: promoted }).tier, guideVersion };
  });
  let batch;
  try {
    // One write: the batch and its proposals together.
    batch = await prisma.knowledgeBatch.create({
      data: {
        clientId: input.clientId,
        sourceId: registered.id,
        via: input.via ?? "MCP",
        note: input.note?.trim() || null,
        // Only the index and the reason: never the dropped text.
        dropped: dropped as Prisma.InputJsonValue,
        createdById: options.createdById === undefined ? actor.id : options.createdById,
        proposals: {
          create: accepted.map(({ item, payload, flags }, i) => ({
            clientId: input.clientId,
            target: item.target,
            action: item.action,
            targetId: item.targetId ?? null,
            payload: payload as Prisma.InputJsonValue,
            reason: item.reason?.trim() || null,
            quote: item.quote?.trim() || null,
            confidence: CONFIDENCE_LEVELS.includes(item.confidence as ConfidenceLike) ? item.confidence : null,
            flags: flags as Prisma.InputJsonValue,
            selfReported: selfReported[i],
            ...snapshot[i],
          })),
        },
      },
    });
  } catch (err) {
    if (registered.created) await prisma.clientSource.delete({ where: { id: registered.id } }).catch(() => {});
    throw err;
  }
  const sensitive = accepted.filter(({ payload }) => isSensitive(payload)).length;
  if (sensitive > 0) {
    const client = await prisma.client.findUniqueOrThrow({ where: { id: input.clientId }, select: { name: true } });
    await notifyRuleApprovers(input.clientId, actor.id, {
      type: SENSITIVE_PROPOSED,
      entityType: "Knowledge",
      words: (t) => ({
        title: t("sensitiveProposed.title", { client: client.name }),
        body: t("sensitiveProposed.body", { count: sensitive, source: `${registered.code} ${source.title}` }).slice(0, 500),
      }),
    });
  }
  await recordAudit({
    actorId: actor.id,
    action: "knowledge_batch.propose",
    entityType: "KnowledgeBatch",
    entityId: batch.id,
    clientId: input.clientId,
    after: { sourceCode: registered.code, proposed: accepted.length, dropped: dropped.length },
  });
  // Only what Claude sent (propose_knowledge): a batch typed on a screen,
  // or one a person assigned to its client, waits as it always did.
  const autoApplied = options.autoApply ? await autoApplyBatch(actor, batch.id, input.clientId) : [];
  return { batchId: batch.id, sourceCode: registered.code, proposed: accepted.length, dropped, secretTaskId, possibleMatches, autoApplied, incomplete, returned, filled, missingSystems: unmapped };
}

/// The AUTO tier on arrival (3.11.2026, approval tiers part 2): each
/// proposal of the batch that approvalTier puts in AUTO is approved now,
/// through approveProposal, as the person who sent it (the identity of the
/// MCP connection), and marked autoApplied. Not when the switch is off,
/// not for a client marked "בלי AI" (it never gets here: lookupClient
/// refuses it first), and not for a kind or a client sent back to a
/// person (lib/auto-apply.ts): those wait like any QUICK proposal. A
/// proposal that fails to apply stays pending for a person.
async function autoApplyBatch(actor: User, batchId: string, clientId: string): Promise<AutoAppliedItem[]> {
  const setting = await autoApplySetting();
  if (!setting.enabled) return [];
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { aiExcluded: true } });
  if (!client || client.aiExcluded) return [];
  const source = await batchSource(batchId);
  const pending = await prisma.knowledgeProposal.findMany({ where: { batchId, state: "PENDING" }, orderBy: { createdAt: "asc" } });
  // Stage 3 of "התיבות שלי" (27.11.2026): from an email thread, a contact's
  // own details changed in that contact's own email enter too.
  const senders = await mailThreadSenders(batchId);
  const contactEmails = senders.length ? await contactEmailsOf(pending.filter((p) => p.target === "CONTACT" && p.targetId).map((p) => p.targetId!)) : new Map<string, string[]>();
  // 12.12.2026, stage 3 of extraction quality: a proposal of a cell a
  // manager moved to automatic enters too (lib/auto-cells.ts), after every
  // check on the item itself; its kind's and client's pauses still hold.
  const promoted = await automaticCellKeys();
  // A sensitive or restricted item is changed by a person, whatever its cell.
  const guards = await itemGuards(pending.filter((p) => p.action !== "CREATE").map((p) => ({ target: p.target, id: p.targetId })));
  const auto = pending.filter((p) => {
    const guard = p.targetId ? guards.get(p.targetId) : undefined;
    if (guard && (guard.sensitivity === "SENSITIVE" || guard.audience !== "ALL_STAFF")) return false;
    const flags = (Array.isArray(p.flags) ? p.flags : []) as ProposalFlag[];
    const payload = p.payload as Record<string, unknown>;
    const level = proposalReviewLevel({ confidence: p.confidence, flags, payload }, source);
    if (approvalTier({ target: p.target as ProposalTargetLike, action: p.action, flags, payload, level, autoCells: promoted }).tier === "AUTO") return true;
    return senders.length > 0 && !!p.targetId && isOwnDetailsUpdate({ target: p.target, action: p.action, payload, flags, level }, { contactEmails: contactEmails.get(p.targetId) ?? [], threadSenders: senders });
  });
  if (auto.length === 0) return [];
  // 28.11.2026: an update counts in its own bucket (autoPauseKey).
  const keyOf = (p: (typeof auto)[number]) => autoPauseKey({ target: p.target as ProposalTargetLike, action: p.action, payload: p.payload as Record<string, unknown> });
  const paused = await evaluateAutoPauses({ clientId, kindKeys: auto.map(keyOf) });
  if (paused.clientPaused) return [];
  const out: AutoAppliedItem[] = [];
  for (const p of auto) {
    if (paused.pausedKinds.has(keyOf(p))) continue;
    try {
      const done = await approveProposal(actor, p.id, {}, { auto: true });
      out.push({ proposalId: p.id, target: p.target as ProposalTargetLike, headline: proposalHeadline(p.target as ProposalTargetLike, done.payload as Record<string, unknown>), resultId: done.resultId });
      if (source?.kind === "EMAIL") await noteEmailAutoApply();
    } catch (err) {
      console.warn("[knowledge] auto-apply left a proposal for a person", p.id, err instanceof Error ? err.message : err);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

/// Open batches, newest first, for the clients this person can reach.
export async function listOpenBatches(actor: User, filter: { clientId?: string } = {}) {
  assertCan(actor.role, "time_entry.create_self");
  const accessible = (await listAccessibleClients(actor)).map((c) => c.id);
  const clientIds = filter.clientId ? accessible.filter((id) => id === filter.clientId) : accessible;
  if (clientIds.length === 0) return [];
  const batches = await prisma.knowledgeBatch.findMany({
    where: { clientId: { in: clientIds }, closedAt: null, awaitingAssignment: false },
    orderBy: { createdAt: "desc" },
    include: {
      client: { select: { id: true, name: true, accountManagerId: true, procedureApprovalSeparation: true } },
      // 12.12.2026: an expired task proposal leaves the screen and
      // list_approvals (lib/proposal-expiry.ts).
      proposals: { where: { state: { not: "EXPIRED" } }, orderBy: { createdAt: "asc" } },
    },
  });
  // The marks of the items the proposals change or may repeat
  // (lib/app-domain/item-guard.ts), as they are now.
  const guards = await itemGuards(
    batches.flatMap((b) =>
      b.proposals.flatMap((p) => [
        ...(p.action !== "CREATE" ? [{ target: p.target as string, id: p.targetId }] : []),
        ...(Array.isArray(p.flags) ? (p.flags as ProposalFlag[]).flatMap((f) => (f.match ? [{ target: p.target as string, id: f.match.id }] : [])) : []),
      ])
    )
  );
  const guardOf = (p: { action: string; targetId: string | null }) => (p.action !== "CREATE" && p.targetId ? guards.get(p.targetId) : undefined);
  for (const b of batches) {
    for (const p of b.proposals) {
      if (guardOf(p)?.sensitivity !== "SENSITIVE" || isSensitive(p.payload)) continue;
      p.payload = markedSensitive(p.payload);
      p.flags = [...((Array.isArray(p.flags) ? p.flags : []) as ProposalFlag[]), SENSITIVE_FLAG] as Prisma.JsonValue;
    }
  }
  const sourceIds = batches.map((b) => b.sourceId).filter((id): id is string => !!id);
  const sources = await prisma.clientSource.findMany({ where: { id: { in: sourceIds } } });
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const userIds = [...new Set(batches.map((b) => b.createdById).filter((id): id is string => !!id))];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  // What a "new version" or a "contradiction" is about, so the reviewer
  // sees both side by side.
  const targetIds = batches.flatMap((b) => b.proposals.map((p) => p.targetId)).filter((id): id is string => !!id);
  const targets = await prisma.clientFact.findMany({
    where: { id: { in: targetIds }, clientId: { in: clientIds } },
    select: { id: true, body: true, knowledgeStatus: true, sources: true },
  });
  const targetById = new Map<string, { id: string; body: string }>(targets.map((t) => [t.id, t]));
  // A change to another kind of item: the item as it is now.
  for (const b of batches) {
    for (const pr of b.proposals) {
      if (pr.targetId && pr.target !== "FACT" && !targetById.has(pr.targetId)) {
        const now = await currentItem(b.clientId, pr.target, pr.targetId);
        if (now) targetById.set(pr.targetId, now);
      }
    }
  }
  // R6: a sensitive proposal is shown to the client's approvers only.
  // Everyone else sees that one is waiting, and for whom, not what it says.
  const approverOf = new Map<string, boolean>();
  const approverNames = new Map<string, string>();
  const approverList = new Map<string, string[]>();
  for (const clientId of new Set(batches.filter((b) => b.proposals.some((p) => isSensitive(p.payload))).map((b) => b.clientId))) {
    approverOf.set(clientId, await canApproveForClient(actor, clientId));
    approverList.set(clientId, (await ruleApproversFor(clientId)).map((u) => u.name));
    approverNames.set(clientId, (approverList.get(clientId) ?? []).join(" או "));
  }
  // What a pending update changes, field by field, against the item as it
  // is now (19.11.2026): the card shows before and after, not a struck-out
  // line with nothing in its place.
  const changesOf = new Map<string, ProposalChange[]>();
  // A fact replaced since (20.11.2026): compared with the version in force,
  // which approving it changes (approveProposal).
  const liveFactOf = new Map<string, string>();
  for (const b of batches) {
    for (const pr of b.proposals) {
      if (pr.state !== "PENDING" || pr.target !== "FACT" || !pr.targetId || pr.action === "CREATE") continue;
      const live = await currentFactVersion(pr.targetId);
      if (live && live !== pr.targetId) {
        liveFactOf.set(pr.id, live);
        const f = await prisma.clientFact.findUnique({ where: { id: live }, select: { id: true, body: true, sources: true } });
        if (f) targetById.set(live, f);
      }
    }
  }
  for (const b of batches) {
    for (const pr of b.proposals) {
      if (pr.state !== "PENDING" || pr.action !== "SUPERSEDE" || !pr.targetId) continue;
      const now = await currentFields(b.clientId, pr.target, liveFactOf.get(pr.id) ?? pr.targetId);
      if (now) changesOf.set(pr.id, proposalChanges((pr.payload ?? {}) as Record<string, unknown>, now));
    }
  }
  // "Already in the file", as it stands now (proposal-existing.ts): an
  // item that entered after the proposal arrived is found too, and one
  // that left is no longer said to be there.
  const alreadyIn = new Map<string, ExistingItem | null>();
  for (const b of batches) {
    for (const pr of b.proposals) {
      if (pr.state === "PENDING" && pr.action === "CREATE") alreadyIn.set(pr.id, await findExisting(b.clientId, pr.target, pr.action, pr.payload as Record<string, unknown>));
    }
  }
  for (const [id, guard] of await itemGuards(batches.flatMap((b) => b.proposals.map((p) => ({ target: p.target as string, id: alreadyIn.get(p.id)?.id }))))) guards.set(id, guard);
  // A batch of Ankora's own file that arrived before 1.11.2026 still
  // carries the R14 flag: approving it no longer lowers anything there.
  const internal = new Set<string>();
  for (const clientId of new Set(batches.map((b) => b.clientId))) if (await isInternalClient(clientId)) internal.add(clientId);
  const withoutR14 = (clientId: string, flags: Prisma.JsonValue) =>
    internal.has(clientId) && Array.isArray(flags) ? ((flags as ProposalFlag[]).filter((f) => f.code !== "R14") as Prisma.JsonValue) : flags;
  // What blocks a pending proposal is said again in today's words, with
  // its suggested wording (3.11.2026): a card stored before then has the
  // old sentence and no wording to approve.
  // What a fact's new version keeps from the version in force, so a card
  // does not ask for what the file already has (withKeptFactFields).
  const keptPayload = new Map<string, Record<string, unknown>>();
  for (const b of batches) {
    for (const pr of b.proposals) {
      if (pr.state === "PENDING" && pr.target === "FACT" && pr.action === "SUPERSEDE") keptPayload.set(pr.id, await withKeptFactFields(pr, (pr.payload ?? {}) as Record<string, unknown>));
    }
  }
  const codesOf = new Map<string, string[]>();
  for (const clientId of new Set(batches.map((b) => b.clientId))) codesOf.set(clientId, await registerCodes(clientId));
  const titleOf = new Map(batches.map((b) => [b.id, b.sourceId ? sourceById.get(b.sourceId)?.title ?? null : null]));
  const restated = (pr: { id: string; clientId: string; batchId: string; target: string; payload: Prisma.JsonValue; state: string }, flags: Prisma.JsonValue): Prisma.JsonValue => {
    if (pr.state !== "PENDING" || !Array.isArray(flags)) return flags;
    const fresh = proposalProblems(pr.target as ProposalTargetLike, keptPayload.get(pr.id) ?? ((pr.payload ?? {}) as Record<string, unknown>), codesOf.get(pr.clientId) ?? [], { sourceTitle: titleOf.get(pr.batchId) });
    return [...fresh, ...(flags as ProposalFlag[]).filter((f) => !PROBLEM_CODES.includes(f.code))] as Prisma.JsonValue;
  };
  // 3.11.2026: what approving a process proposal does to its procedure,
  // for this person and this client (lib/procedure-approval.ts).
  const procedureModeOf = (b: (typeof batches)[number]): ProcessProposalMode =>
    processProposalMode({ userId: actor.id, isManager: canManageClients(actor.role), accountManagerId: b.client.accountManagerId, separation: b.client.procedureApprovalSeparation });
  const modeByClient = new Map(batches.map((b) => [b.clientId, procedureModeOf(b)]));
  const withProcessMode = (clientId: string, flags: Prisma.JsonValue): Prisma.JsonValue =>
    Array.isArray(flags)
      ? ((flags as ProposalFlag[]).map((f) => (f.code === "PROCESS" ? { ...f, message: processProposalFlagMessage(modeByClient.get(clientId) ?? "draft") } : f)) as Prisma.JsonValue)
      : flags;
  // 12.12.2026: "אולי כבר קיימת משימה" only while that task is still open.
  const flaggedTaskIds = batches.flatMap((b) =>
    b.proposals.flatMap((p) => (p.state === "PENDING" && Array.isArray(p.flags) ? (p.flags as ProposalFlag[]).filter((f) => f.code === TASK_EXISTS && f.match).map((f) => f.match!.id) : []))
  );
  const stillOpen = new Set(
    flaggedTaskIds.length
      ? (await prisma.task.findMany({ where: { id: { in: flaggedTaskIds }, deletedAt: null, status: { in: OPEN_STATUSES } }, select: { id: true } })).map((t) => t.id)
      : []
  );
  const withOpenTasks = (flags: Prisma.JsonValue): Prisma.JsonValue =>
    Array.isArray(flags) ? ((flags as ProposalFlag[]).filter((f) => f.code !== TASK_EXISTS || (f.match && stillOpen.has(f.match.id))) as Prisma.JsonValue) : flags;
  const liveFlags = (pr: { id: string; clientId: string; batchId: string; target: string; payload: Prisma.JsonValue; state: string; flags: Prisma.JsonValue }) => {
    const flags = withOpenTasks(withProcessMode(pr.clientId, restated(pr, withoutR14(pr.clientId, pr.flags))));
    return alreadyIn.has(pr.id) ? (withLiveDuplicate((Array.isArray(flags) ? flags : []) as ProposalFlag[], pr.target, alreadyIn.get(pr.id) ?? null) as Prisma.JsonValue) : flags;
  };
  // Stage 3 (lib/auto-cells.ts): the cells moved to automatic, so the card
  // reads the tiers as approving together does.
  const promoted = await automaticCellKeys();
  return batches.map((b) => ({
    ...b,
    promoted,
    /// For list_approvals: whether an item of the file, by id, may be named
    /// to Claude. A function, so it never reaches a client component.
    aiMayName: (id: string) => aiSeesItem(actor, guards.get(id), b.client.accountManagerId),
    source: b.sourceId ? sourceById.get(b.sourceId) ?? null : null,
    createdByName: b.createdById ? nameOf.get(b.createdById) ?? null : null,
    procedureMode: modeByClient.get(b.clientId) ?? ("draft" as ProcessProposalMode),
    proposals: b.proposals.map((p) => {
      const unseen = !seesItem(actor, guardOf(p), b.client.accountManagerId);
      const hidden = unseen || (isSensitive(p.payload) && !approverOf.get(b.clientId));
      const unseenId = (id: string) => !seesItem(actor, guards.get(id), b.client.accountManagerId);
      const already = alreadyIn.get(p.id);
      return hidden
        ? {
            ...p,
            payload: { sensitivity: "SENSITIVE", kind: (p.payload as Record<string, unknown>).kind ?? null } as Prisma.JsonValue,
            // The flags were worded from the full payload when it arrived
            // (a linked name, a similar item), and the reason for a
            // rejection is the approver's. Both reach the screen's client
            // component, and so the page's HTML (level-3 hunt, 22.11.2026).
            // R6 alone stays: its wording is fixed, and it is what marks
            // the proposal sensitive for the ranking and the tiers.
            flags: (Array.isArray(p.flags) ? (p.flags as ProposalFlag[]).filter((f) => f.code === "R6") : []) as Prisma.JsonValue,
            rejectReason: null,
            reason: null,
            quote: null,
            existing: null,
            changes: null as ProposalChange[] | null,
            alreadyIn: null as (ExistingItem & { addsSources: boolean }) | null,
            itemHiddenFromAi: true,
            hiddenFor: unseen ? "מי שרשאי לראות את הפריט" : approverNames.get(b.clientId) || "מי שמאשר מידע רגיש",
            /// ADR 0006: who decides it, by name, for a screen in another
            /// language (empty: whoever approves sensitive information).
            hiddenApprovers: unseen ? ([] as string[]) : approverList.get(b.clientId) ?? ([] as string[]),
          }
        : {
            ...p,
            flags: withoutHiddenMatches((liveFlags(p) ?? []) as ProposalFlag[], unseenId) as Prisma.JsonValue,
            /// The item it changes may not be quoted to Claude (what it
            /// says now), whoever is asking; list_approvals reads this.
            itemHiddenFromAi: !aiSeesItem(actor, guardOf(p), b.client.accountManagerId),
            existing: p.targetId ? targetById.get(liveFactOf.get(p.id) ?? p.targetId) ?? null : null,
            changes: changesOf.get(p.id) ?? null,
            alreadyIn: already ? { ...already, body: unseenId(already.id) ? TARGET_LABELS[p.target] : already.body, addsSources: keepsSources(p.target) && readSourceRefs((p.payload as Record<string, unknown>).sources).length > 0 } : null,
            hiddenFor: null as string | null,
            hiddenApprovers: [] as string[],
          };
    }),
  }));
}

export async function countPendingProposals(actor: User, clientId?: string): Promise<number> {
  const accessible = (await listAccessibleClients(actor)).map((c) => c.id);
  const proposals = await prisma.knowledgeProposal.count({
    where: { state: "PENDING", clientId: clientId ? { in: accessible.filter((id) => id === clientId) } : { in: accessible } },
  });
  if (clientId) return proposals;
  // A meeting waiting for a person to say whose it is counts as one, for
  // whoever may see it: someone with every candidate client.
  const waiting = await prisma.knowledgeBatch.findMany({ where: { awaitingAssignment: true }, select: { candidateClientIds: true } });
  const mine = new Set(accessible);
  return proposals + waiting.filter((b) => b.candidateClientIds.every((id) => mine.has(id))).length;
}

async function findPending(actor: User, id: string) {
  const proposal = await prisma.knowledgeProposal.findUnique({ where: { id } });
  if (!proposal) throw new DomainError("knowledgeProposals.notFound", "ההצעה לא נמצאה.");
  await assertClientAccess(actor, proposal.clientId);
  // 12.12.2026: a task proposal nobody decided within two weeks closed on
  // its own (lib/proposal-expiry.ts). Said as such, not as "decided".
  if (proposal.state === "EXPIRED") throw new DomainError("knowledgeProposals.expired", EXPIRED_PROPOSAL_MESSAGE);
  if (proposal.state !== "PENDING") throw new DomainError("knowledgeProposals.alreadyDecided", "כבר הוחלט על ההצעה הזו.");
  // The item it changes, as it is now: a restricted one is decided only by
  // someone who may see it, and a sensitive one makes the proposal so.
  if (proposal.action !== "CREATE" && proposal.targetId) {
    const guard = (await itemGuards([{ target: proposal.target, id: proposal.targetId }])).get(proposal.targetId);
    const client = await prisma.client.findUnique({ where: { id: proposal.clientId }, select: { accountManagerId: true } });
    if (!seesItem(actor, guard, client?.accountManagerId ?? null)) throw new DomainError("knowledgeProposals.itemRestricted", "ההצעה משנה פריט שמוגבל לחלק מהצוות. מי שרשאי לראות אותו מחליט עליה.");
  }
  return withItemSensitivity(proposal);
}

/// Takes a waiting proposal for one decision, right before anything is
/// written because of it. Two people (or a person and Claude) who both
/// read it as waiting would otherwise both decide: two items from one
/// proposal (level-3 hunt, 22.12.2026). The one who comes second is told
/// it was decided.
async function claimProposal(actor: User, id: string, state: "APPROVED" | "REJECTED" | "TASK") {
  const claimed = await prisma.knowledgeProposal.updateMany({ where: { id, state: "PENDING" }, data: { state, decidedById: actor.id, decidedAt: new Date() } });
  if (claimed.count === 0) throw new DomainError("knowledgeProposals.alreadyDecided", "כבר הוחלט על ההצעה הזו.");
}

/// The work of a claimed decision. When it fails the proposal waits again,
/// in an open batch: another decision may have closed the batch meanwhile.
async function decided<T>(p: { id: string; batchId: string }, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    await prisma.knowledgeProposal.update({ where: { id: p.id }, data: { state: "PENDING", decidedById: null, decidedAt: null } });
    await prisma.knowledgeBatch.update({ where: { id: p.batchId }, data: { closedAt: null } });
    throw err;
  }
}

async function closeIfDone(batchId: string) {
  const pending = await prisma.knowledgeProposal.count({ where: { batchId, state: "PENDING" } });
  if (pending === 0) await prisma.knowledgeBatch.update({ where: { id: batchId }, data: { closedAt: new Date() } });
}

/// The version of a fact in force now (20.11.2026): a fact replaced since
/// follows its replacements. The id itself when it is current; null when
/// no version of it is in the file.
export async function currentFactVersion(id: string): Promise<string | null> {
  let at: string | null = id;
  for (let hops = 0; at && hops < 50; hops++) {
    const f: { id: string; deletedAt: Date | null; knowledgeStatus: string; supersededById: string | null } | null = await prisma.clientFact.findUnique({
      where: { id: at },
      select: { id: true, deletedAt: true, knowledgeStatus: true, supersededById: true },
    });
    if (!f || f.deletedAt) return null;
    if (f.knowledgeStatus !== "SUPERSEDED") return f.id;
    at = f.supersededById;
  }
  return null;
}

/// Proposals still waiting on a fact that a newer version replaced
/// (20.11.2026, Ariel: two meetings proposed the same change, one was
/// approved, and the other could be neither approved nor left). Each moves
/// to the version in force, so the card compares with what the file says
/// now. One that the version in force already says closes as "כבר בתיק",
/// with its sources added there, as that button does. A sensitive one only
/// moves: closing it is for whoever approves sensitive information.
export async function settleProposalsOnReplacedFact(actor: User, factId: string): Promise<{ moved: number; closed: number }> {
  const current = await currentFactVersion(factId);
  if (!current || current === factId) return { moved: 0, closed: 0 };
  const waiting = await prisma.knowledgeProposal.findMany({ where: { target: "FACT", targetId: factId, state: "PENDING", action: { in: ["SUPERSEDE", "CONTRADICT"] } } });
  let moved = 0;
  let closed = 0;
  for (const stored of waiting) {
    const p = await withItemSensitivity(stored);
    const payload = (p.payload ?? {}) as Record<string, unknown>;
    const now = p.action === "SUPERSEDE" && !isSensitive(p.payload) ? await currentFields(p.clientId, "FACT", current) : null;
    if (now && proposalChanges(payload, now).length === 0) {
      const claimed = await prisma.knowledgeProposal.updateMany({ where: { id: p.id, state: "PENDING" }, data: { state: "APPROVED", decidedById: actor.id, decidedAt: new Date() } });
      if (claimed.count === 0) continue;
      const sources = readSourceRefs(payload.sources);
      if (sources.length) await decided(p, () => addClientFactSources(actor, current, sources));
      await prisma.knowledgeProposal.update({ where: { id: p.id }, data: { targetId: current, state: "APPROVED", decidedById: actor.id, decidedAt: new Date(), edited: false, attached: true, resultId: current, bulk: false } });
      await closeIfDone(p.batchId);
      await recordAudit({
        actorId: actor.id,
        action: "knowledge_proposal.attach",
        entityType: "KnowledgeProposal",
        entityId: p.id,
        clientId: p.clientId,
        after: { resultId: current, replaced: factId, sources: sources.map((r) => r.code), headline: proposalHeadline(p.target, payload) },
      });
      closed++;
    } else {
      await prisma.knowledgeProposal.update({ where: { id: p.id }, data: { targetId: current } });
      await recordAudit({ actorId: actor.id, action: "knowledge_proposal.retarget", entityType: "KnowledgeProposal", entityId: p.id, clientId: p.clientId, before: { targetId: factId }, after: { targetId: current } });
      moved++;
    }
  }
  return { moved, closed };
}

/// Writes the proposal into the file, as the person approving it, through
/// the file's own functions. `edits` are the fields the person changed.
function withoutOwnerName<T extends { ownerName?: unknown }>(v: T): Omit<T, "ownerName"> {
  const { ownerName: _o, ...rest } = v;
  return rest;
}

/// Spec 3.1: the owner a proposal names, as a person at Ankora. A name
/// that is nobody, or more than one person, is no owner: the item enters
/// without one, and its flag said so when it arrived.
export async function ownerByName(name: unknown): Promise<string | null> {
  if (typeof name !== "string" || !name.trim()) return null;
  const found = await prisma.user.findMany({
    where: { deletedAt: null, status: "ACTIVE", role: { not: "CLIENT_USER" }, name: { equals: name.trim(), mode: "insensitive" } },
    select: { id: true },
    take: 2,
  });
  return found.length === 1 ? found[0].id : null;
}

/// A rule's parameters as Claude sends them, with entities by name
/// (entityName, entityNames) turned into the ids the checks read. An
/// entity that is not in the file is left out: the rule is then checked
/// for every entity, which is the careful reading.
async function paramsWithEntities(clientId: string, value: Record<string, unknown> | null | undefined) {
  if (!value) return null;
  const { entityName, entityNames, ...rest } = value as Record<string, unknown> & { entityName?: unknown; entityNames?: unknown };
  const out: Record<string, unknown> = { ...rest };
  if (typeof entityName === "string" && entityName.trim()) {
    const id = await entityByName(clientId, entityName.trim());
    if (id) out.entityId = id;
  }
  if (Array.isArray(entityNames)) {
    const ids: string[] = [];
    for (const n of entityNames) {
      if (typeof n !== "string" || !n.trim()) continue;
      const id = await entityByName(clientId, n.trim());
      if (id) ids.push(id);
    }
    if (ids.length) out.entityIds = ids;
  }
  return out;
}

async function apply(
  actor: User,
  p: { clientId: string; target: string; action: string; targetId: string | null; batchId: string; reason: string | null; quote: string | null },
  payload: Record<string, unknown>
) {
  const date = (v: unknown) => (typeof v === "string" && v ? new Date(`${v}T00:00:00Z`) : null);
  const sources = readSourceRefs(payload.sources);
  const ownerId = await ownerByName(payload.ownerName);
  // A change names its owner or keeps the one the item has. A new item
  // nobody named an owner for is kept by the client's account manager
  // (spec 3.1): an item with no owner is an item nobody keeps right.
  const manager = ownerId || p.action !== "CREATE" ? null : (await prisma.client.findUnique({ where: { id: p.clientId }, select: { accountManagerId: true } }))?.accountManagerId ?? null;
  const owner = ownerId ? { ownerId } : manager ? { ownerId: manager } : {};
  // Contacts, systems, entities and processes it names, found in the file
  // now: something approved earlier in the same batch is found too.
  const links = await resolveLinks(p.clientId, p.target, payload);
  const linked = links.fields;
  if (p.action === "CONTRADICT" && p.targetId && isUpdatable(p.target)) {
    return applyContradiction(actor, { clientId: p.clientId, target: p.target, targetId: p.targetId }, proposalHeadline(p.target as ProposalTargetLike, payload), sources);
  }
  if (p.action === "SUPERSEDE" && p.targetId && isUpdatable(p.target)) {
    const schema = PAYLOADS[p.target] as unknown as { partial: () => { parse: (v: unknown) => Record<string, unknown> } };
    const { steps, highlights, outputs, ownerName: _o, params, interimParams, effectiveFrom, reviewBy, ...rest } = withoutLinkNames(schema.partial().parse(payload)) as Record<string, unknown>;
    const fields: Record<string, unknown> = { ...rest, ...linked, ...owner };
    if (p.target === "POLICY") {
      if (params !== undefined) fields.params = await paramsWithEntities(p.clientId, params as Record<string, unknown> | null);
      if (interimParams !== undefined) fields.interimParams = await paramsWithEntities(p.clientId, interimParams as Record<string, unknown> | null);
      if (effectiveFrom !== undefined) fields.effectiveFrom = date(effectiveFrom);
      if (reviewBy !== undefined) fields.reviewBy = date(reviewBy);
    }
    const procedure =
      p.target === "PROCESS" && Array.isArray(steps) && steps.length
        ? { steps: (steps as Record<string, unknown>[]).map(({ systemNames: _s, ...st }, i) => ({ ...st, systemIds: links.stepSystemIds[i] ?? [] })), highlights: highlights as string | null, outputs: outputs as string | null }
        : null;
    return applyUpdate(actor, { clientId: p.clientId, target: p.target, targetId: p.targetId }, fields, sources, procedure);
  }
  if (p.target === "FACT") {
    const f = withoutLinkNames(PAYLOADS.FACT.parse(payload));
    const { ownerName: _o, ...fact } = f;
    const input = { ...fact, ...linked, ...owner, sources, validUntil: date(f.validUntil), decidedAt: date(f.decidedAt) };
    if (p.action === "SUPERSEDE") {
      // A new version is of the same kind (client-facts.ts). Another kind
      // is not: an open question meets its answer, anything else enters
      // as an item of its own (28.10.2026, NUX: a note that answered the
      // question on US vacations failed on approve).
      const old = await prisma.clientFact.findUnique({ where: { id: p.targetId! }, select: { kind: true, answeredAt: true, audience: true, audienceUserIds: true } });
      if (old && old.kind !== f.kind) {
        if (isQuestion(old.kind) && !old.answeredAt) return (await answerClientQuestion(actor, p.targetId!, { answer: f.body, sources })).id;
        // Shown to whoever sees the item it was said about.
        return (await addClientFact(actor, { ...input, audience: old.audience, audienceUserIds: old.audienceUserIds, clientId: p.clientId })).id;
      }
      return (await supersedeClientFact(actor, p.targetId!, input)).id;
    }
    if (p.action === "CONTRADICT") return (await recordContradiction(actor, p.targetId!, { value: f.body, sources })).id;
    return (await addClientFact(actor, { ...input, clientId: p.clientId })).id;
  }
  if (p.target === "CONTACT") return (await addClientContact(actor, { ...withoutLinkNames(withoutOwnerName(PAYLOADS.CONTACT.parse(payload))), ...linked, ...owner, sources, clientId: p.clientId })).id;
  if (p.target === "ORGANIZATION") return (await addClientOrganization(actor, { ...withoutOwnerName(PAYLOADS.ORGANIZATION.parse(payload)), ...owner, sources, clientId: p.clientId })).id;
  if (p.target === "REQUEST_TYPE") return (await addRequestType(actor, { ...withoutLinkNames(withoutOwnerName(PAYLOADS.REQUEST_TYPE.parse(payload))), ...linked, ...owner, sources, clientId: p.clientId })).id;
  // A rule enters the file as "proposed": approving the proposal records
  // what the client said; making it binding is a manager's separate step.
  if (p.target === "POLICY") {
    const r = withoutOwnerName(PAYLOADS.POLICY.parse(payload));
    // 2.12.2026: parameters Claude sent half filled (a required step with
    // tags but no text) failed the approval, and the edit has no field
    // for them. The rule enters as text only; the manager completes them
    // on the rules screen when making it binding.
    const complete = (v: Record<string, unknown> | null) => (v && paramsProblem(r.kind as PolicyKindLike, readParams(r.kind as PolicyKindLike, v)) ? null : v);
    const params = complete(await paramsWithEntities(p.clientId, r.params));
    const interimParams = complete(await paramsWithEntities(p.clientId, r.interimParams));
    return (await addClientPolicy(actor, { ...r, params, interimParams, effectiveFrom: date(r.effectiveFrom), reviewBy: date(r.reviewBy), ...owner, sources, clientId: p.clientId })).id;
  }
  if (p.target === "SYSTEM") return (await addSystemAccess(actor, { ...withoutLinkNames(withoutOwnerName(PAYLOADS.SYSTEM.parse(payload))), ...linked, ...owner, sources, clientId: p.clientId })).id;
  if (p.target === "ENTITY") {
    const { parentName, ownerName: _o, ...e } = PAYLOADS.ENTITY.parse(payload);
    let parentId: string | null = null;
    let unlinked: Partial<Pick<typeof e, "knowledgeStatus" | "toResolve">> = {};
    if (parentName?.trim()) {
      // 6.12.2026: a parent named differently in the file ("RIMED", "Rimed
      // Ltd"), or named as the client itself, is found (lib/entity-parent.ts).
      // One that is not found no longer fails the approval: the entity
      // enters without it, uncertain, with what would close the link.
      const [candidates, client] = await Promise.all([
        prisma.clientEntity.findMany({ where: { clientId: p.clientId, deletedAt: null }, select: { id: true, name: true, legalName: true, parentId: true } }),
        prisma.client.findUnique({ where: { id: p.clientId }, select: { name: true, legalName: true } }),
      ]);
      const parent = pickParentEntity(parentName, candidates, client ?? undefined);
      if (parent) parentId = parent.id;
      else {
        const note = parentNotFoundNote(parentName);
        const status = e.knowledgeStatus === "MISSING" ? "MISSING" : "UNCERTAIN";
        unlinked = { knowledgeStatus: status, toResolve: [e.toResolve?.trim(), note].filter(Boolean).join(" ").slice(0, 500) };
      }
    }
    return (await addClientEntity(actor, { ...e, ...unlinked, ...owner, parentId, sources, clientId: p.clientId })).id;
  }
  if (p.target === "NARRATIVE") {
    const n = PAYLOADS.NARRATIVE.parse(payload);
    try {
      const row = await saveNarrative(actor, { clientId: p.clientId, kind: n.kind, body: n.body, baseVersion: n.baseVersion ?? 0 });
      if (!row) throw new DomainError("knowledgeProposals.narrativeUnchanged", "זה כבר הטקסט שבתיק. דוחים את ההצעה.");
      return row.id;
    } catch (err) {
      if (err instanceof NarrativeConflictError) throw new DomainError("knowledgeProposals.narrativeChanged", "מישהו שינה את הטקסט מאז שההצעה הגיעה. דוחים אותה, ומעדכנים את הטקסט במסך הלקוח.");
      throw err;
    }
  }
  // A process enters as a draft, with its procedure as a draft version:
  // approving the proposal records what was described; a manager approves
  // the procedure separately, after the checks (spec 3.9, decision 1).
  if (p.target === "PROCESS") {
    const { steps, highlights, outputs, ownerName: _o, ...proc } = withoutLinkNames(PAYLOADS.PROCESS.parse(payload));
    const process = await addProcess(actor, { ...proc, ...linked, ...owner, sources, clientId: p.clientId });
    if (steps?.length) {
      const withSystems = steps.map(({ systemNames: _s, ...st }, i) => ({ ...st, systemIds: links.stepSystemIds[i] ?? [] }));
      await saveProcessVersion(actor, process.id, { steps: withSystems, highlights, outputs, baseVersion: 0 });
    }
    return process.id;
  }
  // A client's own date: into the dates, with its reminders, linked to the
  // process it starts. Who is responsible, by name, or whoever approves.
  if (p.target === "DATE") {
    const d = PAYLOADS.DATE.parse(payload);
    const responsible = (await ownerByName(d.responsibleName)) ?? actor.id;
    const created = await createImportantDate(actor, {
      clientId: p.clientId,
      title: d.title,
      type: "CLIENT",
      category: d.category ?? "BUSINESS_FINANCE",
      ...dateSchedule(d),
      responsibleUserId: responsible,
      sensitivity: d.sensitivity ?? undefined,
      notes: d.notes ?? null,
      conditionText: d.conditionText ?? null,
      expectsReceipt: d.expectsReceipt ?? false,
      expectedFrom: d.expectedFrom ?? null,
      createAutoTask: d.taskDaysBefore != null,
      autoTaskLeadDays: d.taskDaysBefore ?? null,
      useDefaultReminders: true,
    });
    if (linked.processId) {
      const now = await prisma.importantDate.findMany({ where: { processId: linked.processId as string, deletedAt: null }, select: { id: true } });
      await linkProcessDates(actor, linked.processId as string, [...now.map((x) => x.id), created.id]);
    }
    if (d.clientVisible) await prisma.importantDate.update({ where: { id: created.id }, data: { clientVisible: true } });
    return created.id;
  }
  if (p.target === "DOMAIN") return (await addClientDomain(actor, { ...PAYLOADS.DOMAIN.parse(payload), clientId: p.clientId })).id;
  // Something to do: a task on the client, with where it came from, so it
  // can be done without going back to the meeting.
  if (p.target === "TASK") {
    const parsed = PAYLOADS.TASK.safeParse(payload);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ");
      throw new DomainError("knowledgeProposals.taskMalformed", `המשימה לא בנויה נכון: ${issues}`, { issues });
    }
    const t = parsed.data;
    const draft = await draftFor({ ...p, payload: payload as Prisma.JsonValue });
    const assignee = await ownerByName(t.assigneeName);
    const task = await createTask(actor, {
      clientId: p.clientId,
      title: draft.title,
      description: draft.description,
      assignedToId: assignee ?? actor.id,
      // 21.10.2026: by when, and under what, even when nobody said.
      dueDate: date(t.dueDate) ?? defaultDueDate(),
      categoryId: await autoCategory(actor, p.clientId, draft.title),
      ...(t.priority ? { priority: t.priority } : {}),
    });
    return task.id;
  }
  throw new DomainError("knowledgeProposals.unknownKind", "סוג פריט לא מוכר.");
}

/// "להשלים בנוסח המוצע": every suggested wording on the proposal, as the
/// card showed it, and the proposal approved with them in one press
/// (Ariel, 3.11.2026). The wordings are worked out here from the proposal
/// as stored, so the browser only says which proposal. Anything else that
/// blocks it is refused as on any approval.
export async function approveWithSuggestion(actor: User, id: string) {
  const proposal = await findPending(actor, id);
  const batch = await prisma.knowledgeBatch.findUnique({ where: { id: proposal.batchId }, select: { sourceId: true } });
  const source = batch?.sourceId ? await prisma.clientSource.findUnique({ where: { id: batch.sourceId }, select: { title: true } }) : null;
  const flags = proposalProblems(proposal.target, await withKeptFactFields(proposal, proposal.payload as Record<string, unknown>), await registerCodes(proposal.clientId), { sourceTitle: source?.title });
  const edits = suggestedFix(flags);
  if (!edits) throw new DomainError("knowledgeProposals.noSuggestion", "אין להצעה הזו נוסח מוצע. משלימים בעריכה, או דוחים.");
  return approveProposal(actor, id, edits);
}

/// `auto`: approved by the server on arrival (autoApplyBatch), not by a
/// person on the screen. Marked autoApplied, with its own audit action.
export async function approveProposal(actor: User, id: string, edits: Record<string, unknown> = {}, options: { bulk?: boolean; auto?: boolean } = {}) {
  assertCan(actor.role, "time_entry.create_self");
  let proposal = await findPending(actor, id);
  // A fact replaced since the proposal arrived (20.11.2026): the proposal
  // moves to the version in force, or closes when that version says it.
  if (proposal.target === "FACT" && proposal.targetId && proposal.action !== "CREATE" && (await currentFactVersion(proposal.targetId)) !== proposal.targetId) {
    await settleProposalsOnReplacedFact(actor, proposal.targetId);
    const after = await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } });
    if (after.state !== "PENDING") return { ...after, procedure: null as ProcedureAlongside | null };
    proposal = after;
  }
  if (isSensitive(proposal.payload)) await assertCanApproveForClient(actor, proposal.clientId);
  const original = await withKeptFactFields(proposal, proposal.payload as Record<string, unknown>);
  // "Not visible to the client" is what an item without the field means:
  // leaving it as it was is no edit.
  const was = (k: string) => original[k] ?? (k === "clientVisible" ? false : null);
  const changed = Object.entries(edits).filter(([k, v]) => k !== "sources" && JSON.stringify(was(k)) !== JSON.stringify(v ?? null));
  const payload = { ...original, ...Object.fromEntries(changed) };
  // An edit is checked for secrets like the original was.
  if (changed.length > 0 && findSecrets(payloadText(Object.fromEntries(changed))).length > 0) {
    throw new DomainError("knowledgeProposals.secretInEdit", "בעריכה יש סיסמה, מפתח או מספר כרטיס. סודות נשמרים בכספת, לא בתיק.");
  }
  // The same checks the card showed, on the text as approved: an edit can
  // fix a problem, and one cannot sneak one in.
  const blocking = proposalProblems(proposal.target, payload, await registerCodes(proposal.clientId)).filter((f) => f.block);
  if (blocking.length) throw new Error(blocking[0].message);
  // Where the file refuses a second copy, say what to do instead of only
  // that it is there (20.10.2026).
  if (["ORGANIZATION", "CONTACT", "SYSTEM"].includes(proposal.target)) {
    const existing = await findExisting(proposal.clientId, proposal.target, proposal.action, payload);
    if (existing) throw new DomainError("knowledgeProposals.alreadyInFile", `${existing.body}: כבר בתיק. "כבר בתיק: הוספת המקור" מוסיף את המקור לפריט שבתיק.`, { item: existing.body });
  }
  // 3.11.2026: the procedure version this proposal brings is approved
  // with it, when this person approves procedures and it passes the
  // checks (approveProcedureAlongside). The version in force before, so
  // only the one it brought is.
  const versionBefore =
    proposal.target === "PROCESS" && proposal.action === "SUPERSEDE" && proposal.targetId
      ? ((await prisma.processVersion.findFirst({ where: { processId: proposal.targetId }, orderBy: { version: "desc" }, select: { version: true } }))?.version ?? 0)
      : 0;
  // An update (28.11.2026): what it changes, field by field, as the card
  // shows it, read before it is written and kept in the approval's audit
  // row, so "נכנס אוטומטית" and list_approvals show it after.
  const fieldsBefore = proposal.action === "SUPERSEDE" && proposal.targetId ? await currentFields(proposal.clientId, proposal.target, proposal.targetId) : null;
  const changes = fieldsBefore ? proposalChanges(payload, fieldsBefore) : null;
  await claimProposal(actor, id, "APPROVED");
  const target = proposal;
  const resultId = await decided(target, () => apply(actor, target, payload));
  // Which fields changed, and whether in wording or in fact
  // (lib/proposal-edits.ts). A change of spaces only is no edit. The names
  // go on the proposal, the values before and after only in the audit row.
  const edit = summarizeProposalEdit(original, payload);
  const edited = edit.editedFields.length > 0;
  const updated = await prisma.knowledgeProposal.update({
    where: { id },
    data: {
      state: "APPROVED",
      decidedById: actor.id,
      decidedAt: new Date(),
      edited,
      editedFields: edit.editedFields,
      resultId,
      payload: payload as Prisma.InputJsonValue,
      // 12.12.2026: together with others or not, on every decision.
      bulk: options.bulk === true,
      ...(options.auto ? { autoApplied: true } : {}),
    },
  });
  await closeIfDone(proposal.batchId);
  await recordAudit({
    actorId: actor.id,
    action: options.auto ? "knowledge_proposal.auto_apply" : "knowledge_proposal.approve",
    entityType: "KnowledgeProposal",
    entityId: id,
    clientId: proposal.clientId,
    ...(edited ? { before: { fields: edit.before } } : {}),
    after: {
      resultId,
      edited,
      headline: proposalHeadline(proposal.target, payload),
      ...(edited ? { editedFields: edit.editedFields, editKind: edit.editKind, fieldKinds: edit.fieldKinds, fields: edit.after } : {}),
      ...(options.bulk ? { bulk: true } : {}),
      ...(changes ? { changes } : {}),
    },
  });
  // The other proposals on the fact this one replaced move to the new
  // version, or close when it already says them (20.11.2026). After this
  // one is closed, so it is not one of them.
  if (proposal.target === "FACT" && proposal.action === "SUPERSEDE" && proposal.targetId) await settleProposalsOnReplacedFact(actor, proposal.targetId);
  // Not on arrival (auto): a procedure is approved by a person.
  const procedure: ProcedureAlongside | null =
    proposal.target === "PROCESS" && !options.auto && resultId && proposal.action !== "CONTRADICT" ? await approveProcedureAlongside(actor, resultId, versionBefore) : null;
  return { ...updated, procedure };
}

/// "כבר בתיק" (20.10.2026): what the proposal says is already in the
/// file. Nothing new is created. The sources it brings are added to the
/// item there, as a change proposal adds them, and the proposal closes
/// as approved, pointing at that item. A date or a domain keeps no
/// sources, so for them it only closes.
export async function attachProposalToExisting(actor: User, id: string) {
  assertCan(actor.role, "time_entry.create_self");
  const proposal = await findPending(actor, id);
  if (isSensitive(proposal.payload)) await assertCanApproveForClient(actor, proposal.clientId);
  const payload = proposal.payload as Record<string, unknown>;
  const existing = await findExisting(proposal.clientId, proposal.target, proposal.action, payload);
  if (!existing) throw new DomainError("knowledgeProposals.noLongerInFile", "הפריט כבר לא בתיק. מאשרים את ההצעה כרגיל.");
  const sources = readSourceRefs(payload.sources);
  await claimProposal(actor, id, "APPROVED");
  await decided(proposal, async () => {
    if (!sources.length || !keepsSources(proposal.target)) return;
    if (proposal.target === "FACT") await addClientFactSources(actor, existing.id, sources);
    else if (isUpdatable(proposal.target)) await applyUpdate(actor, { clientId: proposal.clientId, target: proposal.target, targetId: existing.id }, {}, sources);
  });
  const updated = await prisma.knowledgeProposal.update({
    where: { id },
    data: { state: "APPROVED", decidedById: actor.id, decidedAt: new Date(), edited: false, attached: true, resultId: existing.id, bulk: false },
  });
  await closeIfDone(proposal.batchId);
  await recordAudit({
    actorId: actor.id,
    action: "knowledge_proposal.attach",
    entityType: "KnowledgeProposal",
    entityId: id,
    clientId: proposal.clientId,
    after: { resultId: existing.id, existing: existing.body, sources: sources.map((r) => r.code), headline: proposalHeadline(proposal.target, payload) },
  });
  return updated;
}

/// "כבר טופלה" (29.11.2026, Ariel): a task the extraction found that was
/// done already, or is part of another task. The extraction was right
/// that it was said; it only did not know it was taken care of. So it is
/// not a rejection: it closes as "כבר בתיק" does, approved and attached,
/// with no task opened and nothing in the file, and the measure counts it
/// with "already in the file" (proposal-stats.ts), not with the rejected.
/// A line of what was done, or which task covers it, is optional and kept
/// in the audit row.
export async function closeTaskProposalAsHandled(actor: User, id: string, note?: string | null) {
  assertCan(actor.role, "time_entry.create_self");
  const proposal = await findPending(actor, id);
  if (proposal.target !== "TASK") throw new DomainError("knowledgeProposals.handledOnlyTask", "רק הצעה למשימה נסגרת כ\"כבר טופלה\". פריט שכבר בתיק נסגר ב\"כבר בתיק\".");
  if (isSensitive(proposal.payload)) await assertCanApproveForClient(actor, proposal.clientId);
  const why = note?.trim() ? note.trim().slice(0, 500) : null;
  await claimProposal(actor, id, "APPROVED");
  const updated = await prisma.knowledgeProposal.update({
    where: { id },
    data: { state: "APPROVED", decidedById: actor.id, decidedAt: new Date(), edited: false, attached: true, resultId: null, bulk: false },
  });
  await closeIfDone(proposal.batchId);
  await recordAudit({
    actorId: actor.id,
    action: "knowledge_proposal.handled",
    entityType: "KnowledgeProposal",
    entityId: id,
    clientId: proposal.clientId,
    after: { headline: proposalHeadline(proposal.target, proposal.payload as Record<string, unknown>), ...(why ? { note: why } : {}) },
  });
  return updated;
}

/// The proposal is an item already in the file under another spelling
/// ("איילה" and "איילה מנצור"): approve it as a change to that item,
/// not as a second one. The longer name stays, the emails, phones and
/// domains are added to the item's, and the rest is an ordinary update,
/// with every check the update makes.
export async function mergeProposal(actor: User, id: string, targetId: string) {
  assertCan(actor.role, "time_entry.create_self");
  const proposal = await findPending(actor, id);
  if (proposal.action !== "CREATE" || !isNamedTarget(proposal.target)) throw new DomainError("knowledgeProposals.mergeOnlyNew", "רק הצעה לפריט חדש עם שם אפשר להוסיף לפריט קיים.");
  const target = proposal.target;
  const now = await currentItem(proposal.clientId, target, targetId);
  if (!now) throw new DomainError("knowledgeProposals.existingGone", "הפריט הקיים כבר לא בתיק.");
  const existing = (await namesInFile(proposal.clientId, target)).find((n) => n.id === targetId);
  const payload = { ...(proposal.payload as Record<string, unknown>) };
  const field = nameFieldOf(target);
  if (existing && nameTokens(String(payload[field] ?? "")).length <= nameTokens(existing.name).length) delete payload[field];
  for (const [k, had] of Object.entries(await listsOf(target, targetId))) {
    if (Array.isArray(payload[k])) payload[k] = [...new Set([...had, ...(payload[k] as string[])])];
  }
  const flags = (Array.isArray(proposal.flags) ? (proposal.flags as ProposalFlag[]) : []).filter((f) => f.code !== "DUPLICATE" && f.code !== "SIMILAR");
  const turned = await prisma.knowledgeProposal.updateMany({
    where: { id, state: "PENDING", action: "CREATE" },
    data: { action: "SUPERSEDE", targetId, payload: payload as Prisma.InputJsonValue, flags: flags as Prisma.InputJsonValue },
  });
  if (turned.count === 0) throw new DomainError("knowledgeProposals.alreadyDecided", "כבר הוחלט על ההצעה הזו.");
  try {
    const approved = await approveProposal(actor, id);
    await recordAudit({
      actorId: actor.id,
      action: "knowledge_proposal.merge",
      entityType: "KnowledgeProposal",
      entityId: id,
      clientId: proposal.clientId,
      after: { targetId, into: existing?.name ?? null },
    });
    return approved;
  } catch (err) {
    // Not approved: the proposal goes back to what it was, unless someone
    // else decided it meanwhile.
    await prisma.knowledgeProposal.updateMany({
      where: { id, state: "PENDING" },
      data: { action: "CREATE", targetId: null, payload: proposal.payload as Prisma.InputJsonValue, flags: (proposal.flags ?? []) as Prisma.InputJsonValue },
    });
    throw err;
  }
}

export async function rejectProposal(actor: User, id: string, reason: string, options: { bulk?: boolean } = {}) {
  assertCan(actor.role, "time_entry.create_self");
  const proposal = await findPending(actor, id);
  if (isSensitive(proposal.payload)) await assertCanApproveForClient(actor, proposal.clientId);
  const why = reason.trim();
  // One line, so the next prompt can learn from it (spec 5.4).
  if (!why) throw new DomainError("knowledgeProposals.rejectReasonRequired", "צריך לכתוב בשורה אחת למה ההצעה נדחתה.");
  await claimProposal(actor, id, "REJECTED");
  const updated = await prisma.knowledgeProposal.update({
    where: { id },
    data: { state: "REJECTED", decidedById: actor.id, decidedAt: new Date(), rejectReason: why.slice(0, 500), bulk: options.bulk === true },
  });
  await closeIfDone(proposal.batchId);
  await recordAudit({
    actorId: actor.id,
    action: "knowledge_proposal.reject",
    entityType: "KnowledgeProposal",
    entityId: id,
    clientId: proposal.clientId,
    after: { reason: why, ...(options.bulk ? { bulk: true } : {}) },
  });
  return updated;
}

/// A task from a proposal is due in three business days when nobody said
/// by when (21.10.2026), so it does not sit in the list without a date.
function defaultDueDate(): Date {
  return new Date(`${defaultTaskDue(localDateKey(new Date(), "Asia/Jerusalem"))}T00:00:00Z`);
}

/// The category the task's words point to (lib/app-domain/auto-category.ts),
/// the same pick create_task makes.
async function autoCategory(actor: User, clientId: string, text: string): Promise<string | null> {
  return (await pickCategoryForTask(actor, clientId, text))?.id ?? null;
}

async function draftFor(proposal: { batchId: string; target: string; payload: Prisma.JsonValue; reason: string | null; quote: string | null }) {
  const batch = await prisma.knowledgeBatch.findUnique({ where: { id: proposal.batchId }, select: { sourceId: true } });
  const source = batch?.sourceId ? await prisma.clientSource.findUnique({ where: { id: batch.sourceId }, select: { code: true, title: true, externalRefs: true } }) : null;
  const payload = (proposal.payload ?? {}) as Record<string, unknown>;
  const refs = source && Array.isArray(source.externalRefs) ? (source.externalRefs as { system?: string; id?: string }[]) : [];
  const fireflies = refs.find((r) => r?.system === "FIREFLIES")?.id ?? null;
  const at = readSourceRefs(payload.sources)[0]?.at ?? null;
  return taskFromProposal({
    target: proposal.target as ProposalTargetLike,
    payload,
    reason: proposal.reason,
    quote: proposal.quote,
    source: source ? { code: source.code, title: source.title } : null,
    link: fireflies ? firefliesLink(fireflies, at) : null,
  });
}

/// A proposal that is something to do, not something to know: it opens a
/// task on the client and is closed as "became a task", so it neither
/// enters the file nor counts as a wrong extraction. The person may change
/// the title and description; empty ones take the draft.
export async function proposalToTask(
  actor: User,
  id: string,
  input: { title?: string | null; description?: string | null; assignedToId?: string | null; dueDate?: Date | null; priority?: TaskPriority | null; categoryId?: string | null } = {}
) {
  assertCan(actor.role, "time_entry.create_self");
  const proposal = await findPending(actor, id);
  const blockerInput = { target: proposal.target as ProposalTargetLike, payload: (proposal.payload ?? {}) as Record<string, unknown> };
  const blocker = taskBlocker(blockerInput);
  if (blocker) throw new DomainError("knowledgeProposals.taskBlocked", blocker, { reason: taskBlockerCode(blockerInput) ?? "" });
  const draft = await draftFor(proposal);
  const title = actionTitle(input.title?.trim() || draft.title).slice(0, TASK_TITLE_MAX);
  const titleFrom = { target: proposal.target as ProposalTargetLike, headline: draft.said };
  const problem = taskTitleProblem(title, titleFrom);
  if (problem) throw new DomainError("knowledgeProposals.taskTitle", problem, { reason: taskTitleProblemCode(title, titleFrom) ?? "" });
  const description = input.description?.trim() || draft.description;
  // The same check as on the way in: what the person typed is not saved
  // if it holds a password, a key or a card number.
  if (findSecrets(`${title}\n${description}`).length > 0) throw new DomainError("knowledgeProposals.secretInTask", "בטקסט יש סיסמה, מפתח או מספר כרטיס. צריך להסיר אותם לפני שפותחים משימה.");
  await claimProposal(actor, id, "TASK");
  const task = await decided(proposal, async () => createTask(actor, {
    clientId: proposal.clientId,
    title,
    description,
    assignedToId: input.assignedToId || actor.id,
    dueDate: input.dueDate ?? defaultDueDate(),
    categoryId: input.categoryId || (await autoCategory(actor, proposal.clientId, title)),
    ...(input.priority ? { priority: input.priority } : {}),
  }));
  const updated = await prisma.knowledgeProposal.update({
    where: { id },
    data: { state: "TASK", decidedById: actor.id, decidedAt: new Date(), resultId: task.id, bulk: false },
  });
  await closeIfDone(proposal.batchId);
  await recordAudit({
    actorId: actor.id,
    action: "knowledge_proposal.to_task",
    entityType: "KnowledgeProposal",
    entityId: id,
    clientId: proposal.clientId,
    after: { taskId: task.id, title },
  });
  return { proposal: updated, taskId: task.id };
}

/// `code` and `values`: the failure as a DomainError said it, so a screen
/// can word it in the reader's language (ADR 0006). `error` stays the
/// message, for Claude.
export type BulkResult = { done: string[]; failed: { id: string; error: string; code?: string; values?: DomainErrorValues }[] };

/// Several proposals at once, each decided exactly as on its own, so every
/// check still runs per item and the audit log has a line per item
/// (marked bulk). One that cannot be decided is reported and the rest go
/// on: a bad item does not hold back the good ones.
export async function decideProposals(
  actor: User,
  ids: string[],
  decision: { approve: true } | { approve: false; reason: string }
): Promise<BulkResult> {
  assertCan(actor.role, "time_entry.create_self");
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) throw new DomainError("knowledgeProposals.noneChosen", "לא נבחרו הצעות.");
  if (unique.length > MAX_BULK) throw new DomainError("knowledgeProposals.tooMany", `עד ${MAX_BULK} הצעות בפעם אחת.`, { max: MAX_BULK });
  if (!decision.approve && !decision.reason.trim()) throw new DomainError("knowledgeProposals.bulkRejectReasonRequired", "צריך לכתוב בשורה אחת למה ההצעות נדחות.");
  const out: BulkResult = { done: [], failed: [] };
  const promoted = await automaticCellKeys();
  for (const id of unique) {
    try {
      if (decision.approve) {
        const p = await prisma.knowledgeProposal.findUnique({ where: { id }, select: { clientId: true, batchId: true, target: true, action: true, flags: true, payload: true, confidence: true } });
        if (!p) throw new DomainError("knowledgeProposals.notFound", "ההצעה לא נמצאה.");
        // The flags as they stand now, as the card showed them, and the
        // review level the card read from them.
        const existing = await findExisting(p.clientId, p.target, p.action, p.payload as Record<string, unknown>);
        const flags = withLiveDuplicate((Array.isArray(p.flags) ? p.flags : []) as ProposalFlag[], p.target, existing) as ProposalFlag[];
        const payload = p.payload as Record<string, unknown>;
        const tierInput = {
          target: p.target,
          action: p.action,
          flags,
          payload,
          level: proposalReviewLevel({ confidence: p.confidence, flags, payload }, await batchSource(p.batchId)),
          autoCells: promoted,
        };
        const blocker = bulkApproveBlocker(tierInput);
        if (blocker) throw new DomainError("knowledgeProposals.approveOneByOne", `מאשרים אחת אחת: ${blocker}.`, { reason: bulkApproveBlockerCode(tierInput) ?? "" });
        await approveProposal(actor, id, {}, { bulk: true });
      } else {
        await rejectProposal(actor, id, decision.reason, { bulk: true });
      }
      out.done.push(id);
    } catch (err) {
      out.failed.push({
        id,
        error: err instanceof Error ? err.message : "אירעה שגיאה.",
        ...(err instanceof DomainError ? { code: err.code, values: err.values } : {}),
      });
    }
  }
  return out;
}

/// The source of a proposal's batch, as reviewConfidence reads it.
/// Who wrote in the mailbox thread a batch came from (stage 3 of "התיבות
/// שלי"), or nothing when its source is not one.
async function mailThreadSenders(batchId: string): Promise<string[]> {
  const batch = await prisma.knowledgeBatch.findUnique({ where: { id: batchId }, select: { sourceId: true } });
  if (!batch?.sourceId) return [];
  const src = await prisma.clientSource.findUnique({ where: { id: batch.sourceId }, select: { kind: true, externalRefs: true } });
  if (src?.kind !== "EMAIL") return [];
  const ids = readExternalRefs(src.externalRefs).filter((r) => r.system === "MAIL").map((r) => r.id);
  if (!ids.length) return [];
  const threads = await prisma.mailThread.findMany({ where: { id: { in: ids } }, select: { senders: true } });
  return [...new Set(threads.flatMap((t) => t.senders))];
}

/// For each proposal, whether the contact it is about wrote its source
/// (contactSelfReported), or null. Reads the source only when a proposal
/// is about a contact in the file.
async function selfReportedByIndex(sourceId: string, items: Array<{ target: string; targetId: string | null }>): Promise<Array<boolean | null>> {
  const contactIds = [...new Set(items.filter((p) => p.target === "CONTACT" && p.targetId).map((p) => p.targetId!))];
  if (!contactIds.length) return items.map(() => null);
  const authors = await sourceAuthors(sourceId);
  if (!authors) return items.map(() => null);
  const rows = await prisma.clientContact.findMany({ where: { id: { in: contactIds } }, select: { id: true, person: { select: { emails: true, phones: true } } } });
  const contacts = new Map(rows.map((r) => [r.id, r.person]));
  return items.map((p) => contactSelfReported(p, authors, p.targetId ? contacts.get(p.targetId) : null));
}

/// Who wrote a registered source, as far as Ankora knows
/// (lib/proposal-author.ts, SourceAuthors), or null when it does not say:
/// - a thread of a scanned mailbox: everyone who wrote in it (`senders`,
///   kept since 27.11.2026; a thread without them is unknown);
/// - a stretch of a 1:1 WhatsApp chat: the other side's number, when they
///   wrote in it; a stretch where only our side wrote is known, with no one;
///   a group is unknown (its messages carry a name, not a number);
/// - a recorded call: the number on the other side.
/// A meeting, a document, a task, a Gmail thread or a person who told us
/// is unknown.
async function sourceAuthors(sourceId: string): Promise<SourceAuthors | null> {
  const src = await prisma.clientSource.findUnique({ where: { id: sourceId }, select: { externalRefs: true } });
  if (!src) return null;
  const refs = readExternalRefs(src.externalRefs);
  const emails: string[] = [];
  const phones: string[] = [];
  let known = false;
  const mailIds = refs.filter((r) => r.system === "MAIL").map((r) => r.id);
  if (mailIds.length) {
    const threads = await prisma.mailThread.findMany({ where: { id: { in: mailIds } }, select: { senders: true } });
    for (const t of threads) {
      if (!t.senders.length) continue;
      known = true;
      emails.push(...t.senders);
    }
  }
  for (const r of refs) {
    if (r.system === "WHATSAPP") {
      const w = parseWhatsappRef(r.id);
      if (!w) continue;
      const chat = await prisma.commsConversation.findUnique({ where: { id: w.conversationId }, select: { isGroup: true, otherPhone: true } });
      if (!chat || chat.isGroup || !chat.otherPhone) continue;
      known = true;
      // The stretch's days are Israel's: a few hours either side of UTC
      // midnight are taken in, never a day more.
      const wrote = await prisma.commsMessage.count({
        where: { conversationId: w.conversationId, isSender: false, isDeleted: false, at: { gte: new Date(`${w.from}T00:00:00+03:00`), lt: new Date(Date.parse(`${w.to}T00:00:00Z`) + 86_400_000) } },
      });
      if (wrote > 0) phones.push(chat.otherPhone);
    } else if (r.system === "CALL") {
      const rec = await prisma.callRecording.findUnique({ where: { id: r.id }, select: { otherPhone: true } });
      if (!rec) continue;
      known = true;
      phones.push(rec.otherPhone);
    }
  }
  return known ? { emails, phones } : null;
}

/// Each contact's addresses in the file.
async function contactEmailsOf(contactIds: string[]): Promise<Map<string, string[]>> {
  if (!contactIds.length) return new Map();
  const rows = await prisma.clientContact.findMany({ where: { id: { in: contactIds } }, select: { id: true, person: { select: { emails: true } } } });
  return new Map(rows.map((r) => [r.id, r.person.emails]));
}

function readExternalRefs(v: unknown): Array<{ system: string; id: string }> {
  return Array.isArray(v) ? (v as Array<{ system?: unknown; id?: unknown }>).filter((r) => typeof r?.system === "string" && typeof r?.id === "string").map((r) => ({ system: r.system as string, id: r.id as string })) : [];
}

export async function batchSource(batchId: string): Promise<{ kind: SourceKind; restriction: SourceRestriction } | null> {
  const batch = await prisma.knowledgeBatch.findUnique({ where: { id: batchId }, select: { sourceId: true } });
  if (!batch?.sourceId) return null;
  return prisma.clientSource.findUnique({ where: { id: batch.sourceId }, select: { kind: true, restriction: true } });
}

/// "ביטול" (3.11.2026, the approval tiers): the new item an approved
/// proposal created is taken out of the file again, through the file's own
/// soft delete, as the person reverting. The proposal stays APPROVED and
/// is marked reverted, so what was approved and what was taken back are
/// both known. A new fact, contact, provider or entity, once
/// (revertBlocker); the same access as approving it.
///
/// 19.11.2026: an approved change (SUPERSEDE, CONTRADICT) of a fact,
/// contact, provider, entity, system or request type is taken back too:
/// the item goes back to what it was before it (lib/app-domain/proposal-revert.ts),
/// unless it changed since. A process and a rule are not (revertBlocker).
export async function revertProposal(actor: User, id: string) {
  assertCan(actor.role, "time_entry.create_self");
  const proposal = await prisma.knowledgeProposal.findUnique({ where: { id } });
  if (!proposal) throw new DomainError("knowledgeProposals.notFound", "ההצעה לא נמצאה.");
  await assertClientAccess(actor, proposal.clientId);
  if (isSensitive(proposal.payload)) await assertCanApproveForClient(actor, proposal.clientId);
  const why = revertBlockerOf(proposal);
  if (why) throw new DomainError("knowledgeProposals.cannotRevert", why.message, { reason: why.code, target: proposal.target });
  const resultId = proposal.resultId!;
  // A change: what the item was, read and checked before anything is
  // marked, so a refusal says why in its own words.
  // A new item: what points at it is checked first (12.12.2026,
  // planCreateUndo), so a refusal says why before anything is marked.
  const undo = proposal.action === "CREATE" ? await planCreateUndo(proposal) : await planUndo(proposal);
  // Claimed first, so two presses take the item out once.
  const now = new Date();
  const claimed = await prisma.knowledgeProposal.updateMany({
    where: { id, state: "APPROVED", revertedAt: null },
    data: { revertedAt: now, revertedById: actor.id },
  });
  if (claimed.count === 0) throw new DomainError("knowledgeProposals.alreadyReverted", "ההצעה כבר בוטלה.");
  try {
    if (undo) await undo.run(actor);
    else if (proposal.target === "FACT") await removeClientFact(actor, resultId);
    else if (proposal.target === "CONTACT") await removeClientContact(actor, resultId);
    else if (proposal.target === "ORGANIZATION") await removeClientOrganization(actor, resultId);
    else if (proposal.target === "ENTITY") await removeClientEntity(actor, resultId);
  } catch (err) {
    // Not taken out (removed by hand already, or an entity something now
    // points at), or not put back: the proposal goes back to what it was.
    await prisma.knowledgeProposal.update({ where: { id }, data: { revertedAt: null, revertedById: null } });
    const message = err instanceof Error ? err.message : "אירעה שגיאה.";
    if (undo && proposal.action !== "CREATE") throw new DomainError("knowledgeProposals.notRestored", `הפריט לא הוחזר למה שהיה: ${message}`, { error: message });
    throw new DomainError("knowledgeProposals.notRemoved", `הפריט לא הוסר מהתיק: ${message}`, { error: message });
  }
  await recordAudit({
    actorId: actor.id,
    action: "knowledge_proposal.revert",
    entityType: "KnowledgeProposal",
    entityId: id,
    clientId: proposal.clientId,
    after: {
      resultId,
      target: proposal.target,
      autoApplied: proposal.autoApplied,
      headline: proposalHeadline(proposal.target, proposal.payload as Record<string, unknown>),
      ...(undo && proposal.action !== "CREATE" ? { action: proposal.action, restored: undo.restored } : {}),
    },
  });
  // An auto-applied item taken out is an error of auto-apply: its kind or
  // its client may now go back to a person (lib/auto-apply.ts).
  // The item is out already; a failure here must not say otherwise, and
  // the next arrival of the same client or kind checks again.
  if (proposal.autoApplied) {
    try {
      await evaluateAutoPauses({ clientId: proposal.clientId, kindKeys: [autoPauseKey({ target: proposal.target as ProposalTargetLike, action: proposal.action, payload: proposal.payload as Record<string, unknown> })] });
    } catch (err) {
      console.error("[knowledge] auto-apply pause check after a revert failed", err);
    }
  }
  return prisma.knowledgeProposal.findUniqueOrThrow({ where: { id } });
}

/// Decision 1's measure: of the proposals decided in the window, how many
/// were changed before approval, and how many rejected.
///
/// 12.12.2026 (lib/proposal-quality.ts): task proposals are left out (a
/// task is something to do, approved for other reasons, and it pulled the
/// share down), and `split` gives the share approved as is among those a
/// person decided one at a time, at a high review level against the rest.
export async function proposalQuality(actor: User, since: Date) {
  if (!canManageClients(actor.role)) throw new DomainError("knowledgeProposals.managersOnly", "רק למנהלים.");
  const notTask = { target: { not: "TASK" as const } };
  const [rows, first] = await Promise.all([
    loadQualityRows({ ...notTask, decidedAt: { gte: since }, state: { not: "PENDING" } }),
    // When the first month started: decision 1 is decided after it.
    prisma.knowledgeProposal.findFirst({ where: { ...notTask, decidedAt: { not: null } }, orderBy: { decidedAt: "asc" }, select: { decidedAt: true } }),
  ]);
  const approved = rows.filter((r) => r.state === "APPROVED");
  const split = overallQuality(rows);
  return {
    approved: approved.length,
    editedBeforeApproval: approved.filter((r) => r.edited).length,
    rejected: rows.filter((r) => r.state === "REJECTED").length,
    firstDecidedAt: first?.decidedAt ?? null,
    split: { high: split.high, rest: split.rest },
  };
}
