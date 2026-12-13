import "server-only";
import { FIELD_NOTES_SENTENCE, withFieldNotes } from "@/lib/mcp/field-notes";
import { GET_PROCESS_NOTES, PROCESS_SUMMARY_NOTES } from "@/lib/mcp/tool-field-notes";
import { readClientCall, readClientConversation } from "@/lib/comms/client-comms";
import { whatsappRefId } from "@/lib/comms/extraction-refs";
import { canExtractThread, markThreadsExtracted } from "@/lib/mail-scan/extraction";
import { deniedText } from "@/lib/mcp/comms-tools";
import { localDateKey, TIMEZONE } from "@/lib/timezone";
import { appUrl, batchUrl, fileItemUrl, proposalUrl } from "@/lib/approval-links";
import { aiExcludedClientIds, isDocumentAiExcluded, isTaskAiExcluded } from "@/lib/app-domain/ai-exclusion-db";
import { AI_EXCLUDED_TOOL_MESSAGE } from "@/lib/ai-exclusion";
import { z } from "zod";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { toolFailure, toolJson, toolText } from "@/lib/mcp/errors";
import { lookupClient } from "@/lib/mcp/lookup";
import { actorOf, findTask, TASK_ARGS } from "@/lib/mcp/task-extra-tools";
import { recordRunLesson } from "@/lib/app-domain/process-lessons";
import { LESSON_QUESTION } from "@/lib/process-lessons";
import { TOOL_ANNOTATIONS } from "@/lib/mcp/annotations";
import { publishAs, publishedInput } from "@/lib/mcp/proposal-schema";
import { buildClientFile } from "@/lib/app-domain/client-file-view";
import { toMarkdown } from "@/lib/client-file-document";
import { proposeKnowledge, type ProposalItemInput } from "@/lib/app-domain/knowledge-proposals";
import { proposeAwaitingAssignment } from "@/lib/app-domain/batch-assignment";
import { lookupContact } from "@/lib/app-domain/client-contacts";
import { extractionBrief } from "@/lib/app-domain/extraction-brief";
import { currentGuide, proposeGuide } from "@/lib/app-domain/extraction-guide";
import { DEFAULT_EXTRACTION_GUIDE_LINES, guideLines } from "@/lib/extract-prompt";
import { buildGuideRules, oneLine, sameRules } from "@/lib/extraction-guide-rules";
import { SameDayRunError, startProcessRun } from "@/lib/app-domain/process-runs";
import { listMyRoutines, recordProcessCheck } from "@/lib/app-domain/process-checks";
import { mcpGetProcess, mcpListPolicies, mcpListProcesses } from "@/lib/app-domain/mcp-processes";
import { prisma } from "@/lib/prisma";
import { canSendToAi } from "@/lib/knowledge";
import { describeResolveFailure, resolveByName } from "@/lib/mcp/resolve";
import { ACTION_TAGS, CHANNELS } from "@/lib/process-rules";
import type { User } from "@prisma/client";
import { answerStrangerQuestion, recordStrangerTest, RULE_CHANGE_NEEDS_YES } from "@/lib/app-domain/stranger-tests";
import { STRANGER_ASK_WHO_LABELS, STRANGER_SEVERITY_LABELS, strangerLine, type AnswerFactKind } from "@/lib/stranger-test";
import { clientBrief, clientFileChanges } from "@/lib/app-domain/client-file-live";
import { readSince } from "@/lib/client-file-live";
import { appBaseUrl } from "@/lib/email-templates";
import { saveProcedureTranslation, translationSource } from "@/lib/app-domain/procedure-documents";
import { saveAuditDraft, saveProcedureDraft } from "@/lib/app-domain/processes";
import { DomainError } from "@/lib/domain-error";
import { listSubprocessorRecipients, type SubprocessorRecipient } from "@/lib/app-domain/subprocessor-recipients";
import { updateClient } from "@/lib/app-domain/clients";
import { SUBPROCESSOR_NOTICE_FILE_LINE, SUBPROCESSOR_NOTICE_SOURCE_REQUIRED, SUBPROCESSOR_NOTICE_VALUES } from "@/lib/subprocessor-notice";

/// Ceilings on the list-shaped inputs of this file's tools (security
/// review, 25.10.2026).
///
/// GHSA-mrhx-c7xc-m3w5: zod's array parser collected one issue per failing
/// element, with no cap and no early exit, so an array with no length
/// constraint turned a single authenticated request into an out-of-memory
/// crash. zod 4.6.6 fixes the accumulation; a bound on the schema is what
/// makes the question moot, and it is the right shape for these inputs
/// anyway. lib/mcp/limits.ts holds the matching cap at the SDK layer,
/// which is also what bounds the `z.record` inputs below.
///
/// Each number is well above the widest real call: a meeting has a dozen
/// participants, not fifty, and a procedure has a handful of systems.
const MAX_PARTICIPANTS = 50;
const MAX_ALSO_SOURCES = 20;
const MAX_PROCEDURE_SYSTEMS = 50;
const MAX_PROCEDURE_STEPS = 200;
/// The guide has about a dozen rules; a version is capped at 20000
/// characters by proposeGuide.
const MAX_GUIDE_RULES = 100;

/// A process of one client, by its code ("P3") or its title, the way the
/// user says it. One match or a sentence saying why not.
const MAX_DRAFT_STEPS = 25;

type DraftStepArg = {
  title: string;
  mode?: string;
  offsetBusinessDays?: number | null;
  evidence?: string | null;
  output?: string | null;
  verification?: string | null;
  approver?: string | null;
  requiresApproval?: boolean;
  systems?: string[];
  actions?: string[];
  amountMax?: number | null;
  currency?: string | null;
  channel?: string | null;
};

/// Claude's steps in the stored shape (lib/process-rules.ts readSteps): an
/// approver and systems by name become ids, an amount becomes minor units.
/// A name that matches nobody, or more than one, is said back rather than
/// guessed.
async function draftSteps(actor: User, clientId: string, args: DraftStepArg[]): Promise<{ ok: true; steps: Record<string, unknown>[] } | { ok: false; message: string }> {
  const needsPeople = args.some((s) => s.approver?.trim());
  const needsSystems = args.some((s) => s.systems?.length);
  const [users, contacts, systems] = await Promise.all([
    needsPeople ? prisma.user.findMany({ where: { deletedAt: null, status: "ACTIVE", OR: [{ clientAccess: { some: { clientId } } }, { role: "ANKORA_ADMIN" }] }, select: { id: true, name: true } }) : [],
    needsPeople
      ? prisma.clientContact.findMany({ where: { clientId, deletedAt: null, endedAt: null }, select: { id: true, role: true, sensitivity: true, audience: true, audienceUserIds: true, person: { select: { name: true } } } })
      : [],
    needsSystems ? prisma.systemAccess.findMany({ where: { clientId, deletedAt: null }, select: { id: true, systemName: true, sensitivity: true, audience: true, audienceUserIds: true } }) : [],
  ]);
  const people = [
    ...users.map((u) => ({ id: `u:${u.id}`, name: u.name })),
    ...contacts.filter((c) => canSendToAi(c, actor.id) && (c.person.name || c.role)).map((c) => ({ id: `c:${c.id}`, name: (c.person.name ?? c.role)! })),
  ];
  // Only the systems Claude may read (QA level 3, 13.12.2026): a restricted one
  // was listed back by name when a step named a system that does not exist.
  const systemCandidates = systems.filter((x) => canSendToAi(x, actor.id)).map((x) => ({ id: x.id, name: x.systemName }));
  const out: Record<string, unknown>[] = [];
  for (const [i, s] of args.entries()) {
    const step: Record<string, unknown> = {
      title: s.title,
      mode: s.mode,
      offsetBusinessDays: s.offsetBusinessDays ?? null,
      evidence: s.evidence ?? null,
      output: s.output ?? null,
      verification: s.verification ?? null,
      requiresApproval: s.requiresApproval ?? false,
      actionTags: s.actions ?? [],
      amountMaxMinor: typeof s.amountMax === "number" ? Math.round(s.amountMax * 100) : null,
      currency: s.currency ?? null,
      channel: s.channel ?? null,
    };
    if (s.approver?.trim()) {
      const who = resolveByName(s.approver, people);
      if (who.status !== "ok") return { ok: false, message: `Step ${i + 1}: ${describeResolveFailure(who, "approver", people)}` };
      if (who.match.id.startsWith("u:")) step.approverUserId = who.match.id.slice(2);
      else step.approverContactId = who.match.id.slice(2);
    }
    if (s.systems?.length) {
      const ids: string[] = [];
      for (const name of s.systems) {
        const sys = resolveByName(name, systemCandidates);
        if (sys.status !== "ok") return { ok: false, message: `Step ${i + 1}: ${describeResolveFailure(sys, "system", systemCandidates)} Add it to the client's system map first (propose_knowledge, SYSTEM).` };
        ids.push(sys.match.id);
      }
      step.systemIds = ids;
    }
    out.push(step);
  }
  return { ok: true, steps: out };
}

/// Finds one of the client's processes by code or by name, among the ones
/// Claude may read (canSendToAi) and no others. QA level 3, 13.12.2026: this
/// used to look among every process of the client, so a name that matched
/// nothing listed the codes and titles of sensitive and restricted ones, a
/// name that matched several counted them, and start_process opened a run of
/// a sensitive one and answered with its title. `actorId` is required so that
/// a new caller cannot forget it.
///
/// `includeHidden` is for the one tool whose domain function refuses a hidden
/// process in its own words (get_procedure_for_translation, "Translate it by
/// hand", procedureDocuments.notForAi): the process is found, so the refusal
/// can speak, but no answer of this function ever lists or counts a hidden
/// one.
export async function resolveProcess(client: { id: string; name: string }, query: string, options: { actorId: string; includeRetired?: boolean; includeHidden?: boolean }): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const q = query.trim();
  const all = await prisma.process.findMany({
    where: { clientId: client.id, deletedAt: null, ...(options.includeRetired ? {} : { status: { not: "RETIRED" } }) },
    select: { id: true, code: true, title: true, sensitivity: true, audience: true, audienceUserIds: true },
  });
  const candidates = all.filter((p) => canSendToAi(p, options.actorId));
  const pool = options.includeHidden ? all : candidates;
  const exact = pool.filter((p) => p.code.toLowerCase() === q.toLowerCase() || p.title === q);
  const loose = exact.length ? exact : pool.filter((p) => p.title.includes(q));
  if (loose.length === 1) return { ok: true, id: loose[0].id };
  const shown = loose.filter((p) => canSendToAi(p, options.actorId));
  return {
    ok: false,
    message:
      loose.length === 0
        ? `No process "${q}" for ${client.name}. Processes: ${candidates.map((p) => `${p.code} ${p.title}`).join("; ") || "none yet"}.`
        : `"${q}" matches several processes: ${shown.map((p) => `${p.code} ${p.title}`).join("; ")}. Ask which one.`,
  };
}

// Org brain, phase 2 (claude/org-brain-spec-2026-10-12.md, 6.3 and 8): the
// client file, for Claude.
//
// The same document as the "תיק הלקוח" screen, built by the same code,
// in its "ai" version: no emails, phones, card digits or vault names, and
// nothing marked sensitive. Each item's audience is applied for the
// signed-in person before anything reaches here, so Claude never sees
// what that person could not.
//
// Markdown rather than JSON on purpose: it is read, not parsed, and every
// line already carries its status and its sources in the notation the
// people who wrote it use.

/// propose_knowledge's call, as the SDK validates it. `payload` is any
/// object here on purpose: each item's payload is checked on its own by
/// proposeKnowledge, so one bad item is dropped with its path and the rest
/// go through. What the client is shown is richer: publishedInput adds
/// every target's fields and closed lists, from the same PAYLOADS.
const PROPOSE_INPUT = z.object({
    client: z.string().describe("Client name, as the user said it."),
    sourceCode: z.string().optional().describe("An existing source code in the client's register, e.g. S3."),
    newSource: z
      .object({
        kind: z.enum(["TRANSCRIPT", "CLIENT_DOCUMENT", "TASK", "PERSON", "ANKORA_DOCUMENT", "EMAIL"]),
        title: z.string(),
        date: z.string().optional().describe("YYYY-MM-DD"),
        participants: z.array(z.string()).max(MAX_PARTICIPANTS).optional(),
        firefliesId: z.string().optional(),
        gmailThreadId: z.string().optional().describe("For kind EMAIL: the Gmail thread id, so the same thread is one source."),
        mailThread: z
          .object({
            thread: z.string().describe("The thread's `thread` from list_email_threads_to_extract."),
            through: z.string().describe("ISO time: the newest email read, `newestAt` from read_email_thread."),
          })
          .optional()
          .describe("For kind EMAIL: a thread of a scanned mailbox. The same thread is one source, and it is marked read up to `through`."),
        documentId: z.string().optional().describe("For a document in the client's file (list_documents)."),
        taskId: z.string().optional().describe("For kind TASK: the task the knowledge came out of, such as a mapping task."),
        topicsOnly: z.boolean().optional().describe("True for a restricted meeting: topics only, no quotes."),
        clientConversation: z
          .boolean()
          .optional()
          .describe("For kind ANKORA_DOCUMENT only: true when the document writes down what the client said in a conversation with them (an intake summary typed during the meeting). Its items are then not lowered to uncertain just because Ankora wrote them."),
        whatsapp: z
          .object({
            conversationId: z.string().describe("The conversation's `id` from list_client_communications."),
            from: z.string().describe("YYYY-MM-DD: the first day of messages read."),
            to: z.string().describe("YYYY-MM-DD: the last day of messages read."),
          })
          .optional()
          .describe("For kind PERSON: the stretch of a stored WhatsApp conversation the items came from. The same stretch is one source, and get_extraction_brief tells the next run where to start."),
        callId: z.string().optional().describe("For kind TRANSCRIPT: a recorded call's `id` from list_client_communications, instead of firefliesId."),
      })
      .optional(),
    note: z.string().optional().describe("One line: what was read, what was left out."),
    uncertain: z
      .object({
        candidates: z.array(z.string()).min(2).max(6).describe("Every client the meeting could belong to, by name, including `client`."),
        reason: z.string().describe("Why `client` is the likely one: what in the title or the content points to it."),
      })
      .optional()
      .describe("Only when it is not clear whose meeting this is. Needs newSource of kind TRANSCRIPT."),
    items: z
      .array(
        z.object({
          target: z.enum(["FACT", "CONTACT", "ORGANIZATION", "SYSTEM", "REQUEST_TYPE", "POLICY", "ENTITY", "NARRATIVE", "PROCESS", "DOMAIN", "TASK", "DATE"]),
          action: z.enum(["CREATE", "SUPERSEDE", "CONTRADICT"]).optional(),
          targetId: z.string().optional(),
          payload: z.record(z.string(), z.unknown()),
          at: z.string().optional(),
          alsoSources: z.array(z.string()).max(MAX_ALSO_SOURCES).optional(),
          reason: z.string().optional(),
          quote: z.string().optional(),
          // 5.11.2026: required. Left out, the review screen showed every
          // such item as medium with "Claude did not say", which said
          // nothing about the item.
          confidence: z
            .enum(["HIGH", "MEDIUM", "LOW"])
            .describe("How sure you are of this item. Required on every item, a TASK or DATE too: the review screen orders by it, lowest first."),
          status: z
            .enum(["CONFIRMED", "UNCERTAIN", "MISSING"])
            .optional()
            .describe(
              "CONFIRMED: the client or their supplier said or showed it explicitly. UNCERTAIN: said, but not clearly or not by them (add payload.toResolve). MISSING: needed and not known (add payload.toResolve). Left out: HIGH confidence is CONFIRMED, anything else UNCERTAIN. Not for NARRATIVE, DOMAIN, TASK, DATE or a QUESTION fact."
            ),
          client: z.string().optional().describe("For a meeting about several clients: this item's client, by name. Defaults to `client`."),
        })
      )
      .min(1)
      .max(60),
  });

/// Kept short, with STATUS first: Claude clients cut a tool description
/// after about 4,000 characters (31.10.2026 the cut fell in the middle of
/// the payloads). The fields and their values are in the schema; only what
/// the schema cannot say is here. tests/unit/mcp/propose-knowledge-status
/// holds the length.
/// The register ref of a WhatsApp stretch or a recorded call named as a
/// source, once it is checked to be one the user may read for this client,
/// and its date: the stretch's first day, or the call's (12.12.2026). The
/// first day is when what it says began; the overview's chart shows when
/// knowledge was created, not when Ankora read it (Ariel).
async function commsSourceRef(
  actor: User,
  clientId: string,
  ns: { kind: string; whatsapp?: { conversationId: string; from: string; to: string }; callId?: string },
): Promise<{ system: "WHATSAPP" | "CALL"; id: string; at: Date } | { refusal: string }> {
  if (ns.whatsapp && ns.callId) return { refusal: "newSource names one source: `whatsapp` or `callId`, not both." };
  if (ns.whatsapp) {
    if (ns.kind !== "PERSON") return { refusal: "A WhatsApp conversation is a source of kind PERSON." };
    const { conversationId, from, to } = ns.whatsapp;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return { refusal: "newSource.whatsapp needs `from` and `to` as YYYY-MM-DD, from not after to." };
    const read = await readClientConversation(actor, clientId, conversationId.trim().slice(0, 100), { since: null, before: null, limit: 1 });
    if ("denied" in read) return { refusal: deniedText(read) };
    return { system: "WHATSAPP", id: whatsappRefId(read.conversation.id, from, to), at: new Date(`${from}T00:00:00Z`) };
  }
  if (ns.kind !== "TRANSCRIPT") return { refusal: "A recorded call is a source of kind TRANSCRIPT." };
  const call = await readClientCall(actor, clientId, ns.callId!.trim().slice(0, 100));
  if ("denied" in call) return { refusal: deniedText(call) };
  return { system: "CALL", id: call.call.id, at: call.call.at };
}

export const PROPOSE_KNOWLEDGE_DESCRIPTION = [
  "Sends proposed items for a client's file, from ONE source (a meeting, a document, an email thread). Nothing enters the file until a person approves it on Ankora's review screen, except AUTO.",
  "STATUS, on each item as `status`: CONFIRMED (the client or their supplier said or showed it explicitly), UNCERTAIN (said unclearly, or only by Ankora) or MISSING (needed, and we do not have it). With UNCERTAIN or MISSING add payload.toResolve: what would close it. Left out, HIGH confidence is CONFIRMED and anything else UNCERTAIN. Not used on NARRATIVE, DOMAIN, TASK, DATE or a QUESTION fact.",
  "FIELDS: each item's `payload` is described in the schema per target (payload.anyOf, titled by target), with every closed list. For example FACT.kind (SCOPE_IN, SCOPE_OUT, PREFERENCE, REQUIREMENT, LOCATION, FINANCE, TEMPORARY, ONE_OFF_DECISION, QUESTION, NOTE) and FACT.topic (COMMUNICATION, REPORTING, DOCUMENTS, AUTOMATION, ADMINS, PAYMENTS, SUPPLIERS, OTHER). A value outside a list drops that item, and the reply says where (items[0].payload.topic).",
  "Each item needs `reason` (one sentence: why it is true and where it was said) and `confidence` (the review screen orders by it), and should have `at` (minute in the recording, \"08:13\"). `quote` is optional and short, never from a topics-only source.",
  "SOURCE: `sourceCode` (\"S3\") for a source in the client's register (get_client_file lists it), or `newSource` to register one; it is registered only when at least one item is kept. A source is found again by firefliesId, gmailThreadId (EMAIL), callId or whatsapp (see get_extraction_brief), so sending it twice makes no second source. An email thread is a source only when it is this client's; quote only what the client or their supplier wrote.",
  "CHANGES: to change an item already in the file, action SUPERSEDE with `targetId` (the id after the item in get_client_file) and only the fields that change. When someone said otherwise and it is not clear who is right, CONTRADICT with its targetId: nothing is overwritten. Never propose a second item for something in the file: names vary between meetings (\"Washington DOR\" and \"Washington Department of Revenue\"), so look for one first. The reply's `possibleMatches` lists new items that may already exist; resend them as SUPERSEDE or leave them to the reviewer.",
  "NAMES (entityName, routeToNames, systemNames and the like) link to the item in the file with that name on approval; name only what is in the file or in the same batch. Every payload except NARRATIVE, DOMAIN, TASK and DATE may carry externalRefs, ownerName (the person at Ankora who keeps it right) and clientVisible (true only when it is the client's to see; never with sensitivity SENSITIVE or doNotDisclose).",
  "Fill interimStatement (APPROVAL_REQUIRED/THRESHOLD rules) and verification (AUTOMATED steps).",
  "Never include passwords, keys or card numbers: such an item is dropped and a task to change the secret opens. sensitivity SENSITIVE for medical, political or personal information. Leave out small talk, guesses and Ankora's own commercial terms.",
  "WHOSE MEETING: a participant from a client's domain decides. A meeting about several clients: each item its own `client`, with newSource. Not clear and nobody decides: pass the likely `client` and `uncertain` with all candidates; nothing enters a file until a person picks.",
  "AUTO: a new plain fact, contact, provider or entity read as HIGH, not sensitive or flagged, may enter on arrival (`enteredFile`): tell the user which, with the `result` links.",
].join(" ");

export function registerClientFileTools(server: McpServer): void {
  server.registerTool(
    "get_client_file",
    {
      title: "Get client file",
      description:
        "Returns a client's file as one Markdown document, in Ankora's standard order: identity and legal entities, scope, people, preferences, requirements, the client's rules (follow them; a proposed rule's interim rule applies until it is approved), systems and access, suppliers, processes (with each one's approved procedure, whether it runs and why not, how well it is documented, and its gaps), finance, communication, dates, temporary information, one-off decisions, open questions, items awaiting confirmation, recent updates, and the source legend. Lines not yet confirmed say so, with what would confirm them; sources appear as [S1 08:13]. Contact details and sensitive items are left out. Read it before working on a client you have not worked on in this conversation, and before drafting anything to the client or their suppliers. Read earlier in the conversation: get_client_changes says what changed since.",
      inputSchema: z.object({ client: z.string().describe("Client name, as the user said it.") }),
      annotations: TOOL_ANNOTATIONS.get_client_file,
    },
    async (args: { client: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const doc = await buildClientFile(actor, client.value.id, { audience: "ai" });
        return toolText(toMarkdown(doc));
      } catch (err) {
        console.error("[mcp] get_client_file failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "get_client_brief",
    {
      title: "Get client brief",
      description:
        "A one-page brief of a client's file: who they are, their preferences and requirements, the rules to follow, finance and approval rules, how to communicate with them, what is temporary, open questions and specific working rules in full; people, systems, suppliers and processes by name and id; the next dates; and every \"do not tell\" in one list. Use it for a short question or a short message. For a process, a supplier, a document or anything longer, read get_client_file. Same rules as the file: no contact details, nothing sensitive. To stay short it leaves out the source codes, the owners and the ids of text items; get_client_file has them.",
      inputSchema: z.object({ client: z.string().describe("Client name, as the user said it.") }),
      annotations: TOOL_ANNOTATIONS.get_client_brief,
    },
    async (args: { client: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        return toolText(await clientBrief(actor, client.value.id));
      } catch (err) {
        console.error("[mcp] get_client_brief failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_subprocessor_notice_recipients",
    {
      title: "List sub-processor notice recipients",
      description:
        "P8 step 8: who is told about a new sub-processor, and how. Every client Ankora works for (active or paused, not Ankora's internal client) in three groups: `email` (the client's contract commits Ankora to tell it, with the contract and section), `emailToBeSafe` (nobody checked the contract yet: email it too, and say in the run that it is unchecked), and `websiteOnly` (no such commitment: the website update is enough). Only an explicit commitment in the client's own contract counts. A client marked \"בלי AI\" is never named here, only counted in `aiExcludedLeftOut`: tell the user to take those from the clients screen. Managers only. Read-only.",
      inputSchema: z.object({}),
      annotations: TOOL_ANNOTATIONS.list_subprocessor_notice_recipients,
    },
    async (_args: Record<string, never>, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const groups = await listSubprocessorRecipients(actor);
        const base = appBaseUrl();
        let aiExcludedLeftOut = 0;
        const shape = (list: SubprocessorRecipient[]) =>
          list.flatMap((c) => {
            if (c.aiExcluded) {
              aiExcludedLeftOut += 1;
              return [];
            }
            return [
              {
                client: c.name,
                status: c.status,
                source: c.source,
                checkedOn: c.checkedAt ? c.checkedAt.toISOString().slice(0, 10) : null,
                url: `${base}/app/clients/${c.id}`,
              },
            ];
          });
        return toolJson({
          email: shape(groups.committed),
          emailToBeSafe: shape(groups.unchecked),
          websiteOnly: shape(groups.notCommitted),
          aiExcludedLeftOut,
        });
      } catch (err) {
        console.error("[mcp] list_subprocessor_notice_recipients failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "set_client_subprocessor_notice",
    {
      title: "Set a client's sub-processor notice answer",
      description:
        "Records whether a client's own contract commits Ankora to tell it, by email and ahead of time, about a new sub-processor (P8 step 8), exactly as the client settings form does. COMMITTED: the contract says so. NOT_COMMITTED: it does not (section 6 of the standard data processing addendum on the website does not count on its own). UNCHECKED: nobody has read the contract; it clears the source. COMMITTED and NOT_COMMITTED need `source`: the contract, its date and the section, in the user's language. `documentId` (optional) cites a contract already filed in this client's file (list_documents). Managers only. Call it only after the user approved the answer and the source for that client. Who and when are recorded automatically, with an audit line.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        notice: z.enum(SUBPROCESSOR_NOTICE_VALUES as unknown as [string, ...string[]]).describe("COMMITTED, NOT_COMMITTED or UNCHECKED."),
        source: z.string().max(300).optional().describe("The contract, its date and the section. Required unless UNCHECKED."),
        documentId: z.string().max(64).optional().describe("A document filed in this client's file, from list_documents."),
      }),
      annotations: TOOL_ANNOTATIONS.set_client_subprocessor_notice,
    },
    async (args: { client: string; notice: string; source?: string; documentId?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const notice = args.notice as (typeof SUBPROCESSOR_NOTICE_VALUES)[number];
        // The domain refuses both of these too, but with a plain Error that
        // toolFailure hides; said here, the model can ask for what is missing.
        if (notice !== "UNCHECKED" && !args.source?.trim()) return toolText(SUBPROCESSOR_NOTICE_SOURCE_REQUIRED);
        if (notice !== "UNCHECKED" && args.documentId) {
          const doc = await prisma.clientDocument.findFirst({
            where: { id: args.documentId, clientId: client.value.id, deletedAt: null },
            select: { id: true },
          });
          if (!doc) return toolText(`No document ${args.documentId} is filed in the file of ${client.value.name}. Use list_documents with this client, or leave documentId out.`);
        }
        const saved = await updateClient(actor, client.value.id, {
          subprocessorNotice: { notice, source: args.source ?? null, documentId: args.documentId ?? null },
        });
        return toolJson({
          client: client.value.name,
          notice: saved.subprocessorNotice,
          meaning: SUBPROCESSOR_NOTICE_FILE_LINE[saved.subprocessorNotice],
          source: saved.subprocessorNoticeSource,
          documentId: saved.subprocessorNoticeDocumentId,
          url: `${appBaseUrl()}/app/clients/${client.value.id}?tab=work`,
        });
      } catch (err) {
        console.error("[mcp] set_client_subprocessor_notice failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "get_client_changes",
    {
      title: "Get client file changes",
      description:
        "What changed in a client's file since a date: every item added or changed, as it is now and in its section, and what left the file (removed, replaced by a new version, retired). Use it when you read the file earlier in this conversation, or in a run that repeats (pass the time of the last run), instead of reading the whole file again. since: YYYY-MM-DD or an ISO time, at most 90 days back; omitted, the last 7 days.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        since: z.string().optional().describe("YYYY-MM-DD or ISO time. Default: 7 days ago."),
      }),
      annotations: TOOL_ANNOTATIONS.get_client_changes,
    },
    async (args: { client: string; since?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const now = new Date();
        const since = readSince(args.since, now);
        if ("error" in since) return toolText(since.error);
        return toolText(await clientFileChanges(actor, client.value.id, since.since, now));
      } catch (err) {
        console.error("[mcp] get_client_changes failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "propose_knowledge",
    {
      title: "Propose knowledge for a client file",
      description: PROPOSE_KNOWLEDGE_DESCRIPTION,
      // Published with each target's payload fields and closed lists, from
      // the schemas the server validates with (lib/mcp/proposal-schema.ts).
      inputSchema: publishAs(PROPOSE_INPUT, () => publishedInput(PROPOSE_INPUT)),
      annotations: TOOL_ANNOTATIONS.propose_knowledge,
    },
    async (
      args: {
        client: string;
        sourceCode?: string;
        newSource?: { kind: "TRANSCRIPT" | "CLIENT_DOCUMENT" | "TASK" | "PERSON" | "ANKORA_DOCUMENT" | "EMAIL"; title: string; date?: string; participants?: string[]; firefliesId?: string; gmailThreadId?: string; documentId?: string; taskId?: string; topicsOnly?: boolean; clientConversation?: boolean; whatsapp?: { conversationId: string; from: string; to: string }; callId?: string; mailThread?: { thread: string; through: string } };
        note?: string;
        uncertain?: { candidates: string[]; reason: string };
        items: (ProposalItemInput & { client?: string })[];
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        if (!args.sourceCode && !args.newSource) return toolText("Say where this comes from: pass `sourceCode` for a source already in the register, or `newSource`.");
        const ns = args.newSource;
        // 28.10.2026: a "בלי AI" task or document is not a source. The
        // client is checked by lookupClient; these two arrive as raw ids.
        if (ns?.taskId && (await isTaskAiExcluded(ns.taskId))) return toolText(AI_EXCLUDED_TOOL_MESSAGE);
        if (ns?.documentId && (await isDocumentAiExcluded(ns.documentId))) return toolText(AI_EXCLUDED_TOOL_MESSAGE);
        if (ns?.date && !/^\d{4}-\d{2}-\d{2}$/.test(ns.date)) return toolText("newSource.date must be YYYY-MM-DD.");
        if (ns?.kind === "EMAIL" && !ns.gmailThreadId && !ns.mailThread) return toolText("newSource of kind EMAIL needs `mailThread` (a scanned mailbox's thread) or `gmailThreadId`, so the same thread is never registered twice.");
        // Stage 3 of "התיבות שלי" (27.11.2026): a thread of a scanned mailbox
        // must be one the user may extract from, and this client's.
        if (ns?.mailThread) {
          if (ns.kind !== "EMAIL") return toolText("A mailbox thread is a source of kind EMAIL.");
          if (!(await canExtractThread(actor, ns.mailThread.thread, client.value.id))) return toolText("That thread is not this client's, or you may not extract from it. list_email_threads_to_extract gives the threads.");
          if (Number.isNaN(Date.parse(ns.mailThread.through))) return toolText("newSource.mailThread.through must be an ISO time (`newestAt` from read_email_thread).");
        }
        // 14.11.2026: a stretch of a stored WhatsApp conversation, or a
        // recorded call, must be one the user may read for this client
        // (lib/comms/client-comms.ts), and is found again by its ref.
        const comms = ns?.whatsapp || ns?.callId ? await commsSourceRef(actor, client.value.id, ns) : null;
        if (comms && "refusal" in comms) return toolText(comms.refusal);
        if (comms && args.items.some((i) => i.client && i.client.trim() !== args.client.trim())) {
          return toolText("A WhatsApp conversation or a call is one client's: send its items under `client` only.");
        }
        const newSource = ns
          ? {
              kind: ns.kind,
              title: ns.title,
              // 12.12.2026 (Grantor): a source Claude sent without a date
              // read on the client's overview as knowledge that arrived the
              // day it was registered. What the source itself says when
              // was it: a WhatsApp stretch's first day, the call, the
              // newest email read (a thread's first email is not kept).
              occurredAt: ns.date ? new Date(`${ns.date}T00:00:00Z`) : comms ? comms.at : ns.mailThread ? new Date(ns.mailThread.through) : null,
              participants: ns.participants,
              externalIds: comms ? [comms.id] : ns.mailThread ? [ns.mailThread.thread] : [ns.firefliesId, ns.gmailThreadId, ns.documentId, ns.taskId].filter((v): v is string => !!v),
              ...(comms ? { externalSystem: comms.system } : ns.mailThread ? { externalSystem: "MAIL" as const } : {}),
              restriction: ns.topicsOnly ? ("TOPICS_ONLY" as const) : ("NONE" as const),
              ...(ns.kind === "ANKORA_DOCUMENT" && ns.clientConversation ? { weight: "PRIMARY" as const } : {}),
            }
          : null;
        const items = args.items.map(({ client: _client, ...item }) => item);

        // Spec 5.1, step 3: not clear whose meeting it is.
        if (args.uncertain) {
          if (args.items.some((i) => i.client)) return toolText("`uncertain` is for a meeting of one client that is not clear. A meeting about several clients sets `client` on each item instead.");
          if (!newSource || newSource.kind !== "TRANSCRIPT") return toolText("`uncertain` needs `newSource` of kind TRANSCRIPT: a waiting meeting is in no client's register yet.");
          const candidateIds: string[] = [];
          for (const name of args.uncertain.candidates) {
            const c = await lookupClient(actor, name);
            if (!c.ok) return toolText(c.message);
            candidateIds.push(c.value.id);
          }
          const waiting = await proposeAwaitingAssignment(actor, {
            proposedClientId: client.value.id,
            candidateClientIds: candidateIds,
            reason: args.uncertain.reason,
            source: newSource,
            note: args.note,
            items,
          });
          return toolJson({
            ...waiting,
            next:
              waiting.waiting > 0
                ? `${waiting.waiting} items are waiting for a person to say whose meeting this was, on Ankora's approvals screen (/app/approvals, tab "ידע מהחילוץ"). They enter no file, and no register, until then.`
                : "Nothing was kept.",
          });
        }

        // Spec 5.1, step 4: a meeting about several clients, item by item.
        const groups = new Map<string, { id: string; name: string; items: ProposalItemInput[]; indexes: number[] }>();
        for (const [index, item] of args.items.entries()) {
          let target = client.value;
          if (item.client && item.client.trim() !== args.client.trim()) {
            const c = await lookupClient(actor, item.client);
            if (!c.ok) return toolText(`Item ${index}: ${c.message}`);
            target = c.value;
          }
          const g = groups.get(target.id) ?? { id: target.id, name: target.name, items: [], indexes: [] };
          g.items.push(items[index]);
          g.indexes.push(index);
          groups.set(target.id, g);
        }
        if (groups.size > 1 && !newSource) return toolText("A meeting about several clients needs `newSource`: a source code belongs to one client's register.");
        const batches = [];
        for (const g of groups.values()) {
          const result = await proposeKnowledge(
            actor,
            { clientId: g.id, source: args.sourceCode && groups.size === 1 ? { code: args.sourceCode } : newSource!, note: args.note, via: "MCP", items: g.items },
            // 3.11.2026: the AUTO tier enters on arrival (approval tiers).
            // 20.11.2026: what a card would hold back comes back to Claude.
            { indexes: g.indexes, autoApply: true, returnIncomplete: true }
          );
          const base = appBaseUrl();
          const { autoApplied, ...rest } = result;
          // 2.11.2026: the batch itself on the review screen, not the screen.
          batches.push({
            client: g.name,
            ...rest,
            // What entered the file on arrival, each with the item in the
            // file (`result`) and the proposal (`url`), where it is undone.
            enteredFile: (autoApplied ?? []).map((a) => ({
              proposalId: a.proposalId,
              says: a.headline,
              url: proposalUrl(base, g.id, a.proposalId),
              ...(a.resultId ? { result: fileItemUrl(base, g.id, a.resultId) } : {}),
            })),
            reviewUrl: result.batchId ? batchUrl(base, g.id, result.batchId) : null,
          });
        }
        // Stage 3: the thread was read up to `through`; the next run starts after it.
        if (ns?.mailThread) await markThreadsExtracted(actor, [{ thread: ns.mailThread.thread, through: ns.mailThread.through }]);
        const entered = batches.reduce((n, b) => n + b.enteredFile.length, 0);
        const proposed = batches.reduce((n, b) => n + b.proposed, 0) - entered;
        const matched = batches.reduce((n, b) => n + b.possibleMatches.filter((m) => m.target !== "TASK").length, 0);
        // 12.12.2026: task proposals that may repeat a task the client has open.
        const taskMatched = batches.reduce((n, b) => n + b.possibleMatches.filter((m) => m.target === "TASK").length, 0);
        const tasksProposed = batches.some((b) => b.proposed > 0) && items.some((it) => it.target === "TASK");
        const incomplete = batches.reduce((n, b) => n + (b.incomplete?.length ?? 0), 0);
        const returned = new Set(batches.flatMap((b) => (b.returned ?? []).map((r) => r.index))).size;
        const filled = new Set(batches.flatMap((b) => (b.filled ?? []).map((r) => r.index))).size;
        const unmapped = batches.reduce((n, b) => n + (b.missingSystems?.length ?? 0), 0);
        const next =
          (proposed > 0
            ? `${proposed} proposals are waiting for a person to approve them: \`reviewUrl\` opens them on Ankora's approvals screen, and list_approvals with decide_knowledge_proposals decides them from here once the user says so. ${entered > 0 ? "These are not in the file yet." : "Nothing is in the file yet."}`
            : entered > 0
              ? "Nothing else waits for approval."
              : "Nothing was proposed.") +
          (returned > 0
            ? ` ${returned} item(s) were NOT kept (\`returned\`): each is missing something a person would otherwise have to fill in on the approvals screen. Complete each one yourself from what you know (the meeting, the client file) and call propose_knowledge again with only those items and the same source (\`sourceCode\` when it is set; otherwise \`newSource\` as before). Do this before telling the user you are done. Only when the information is truly not known: send it as UNCERTAIN with toResolve, or tell the user what is missing.`
            : "") +
          (filled > 0
            ? ` ${filled} item(s) were completed on arrival with the card's suggested wording (\`filled\`: what was missing, and what was written). Where you know better (what would confirm an uncertain item, the interim rule), send a SUPERSEDE of the item once it is approved, or tell the user.`
            : "") +
          (unmapped > 0
            ? ` ${unmapped} system name(s) a process uses are not in the client's system map (missingSystems), so the process would enter without linking them. Before telling the user you are done, call propose_knowledge again with the same source and a SYSTEM item for each (systemName exactly as the process wrote it, purpose, accessStatus, confidence). Where \`similar\` lists a system already in the map that is the same one, do not add it: tell the user, so the name is corrected on the process's card before it is approved. The process links when its systems are approved before it.`
            : "") +
          (entered > 0
            ? ` ${entered} entered the client's file automatically (\`enteredFile\`): tell the user which, with each \`result\` link. A person may still look at them on the approvals screen, and "ביטול" there takes one out again. Since 28.11.2026 an update (SUPERSEDE) read as HIGH of a plain fact, contact, provider, entity, system or request type enters too, and "ביטול" puts its item back as it was: send HIGH on a SUPERSEDE only when the source states the new value outright.`
            : "") +
          (matched > 0 ? ` ${matched} of them may be items already in the file under another spelling (possibleMatches): if they are, propose a SUPERSEDE of the existing id instead.` : "") +
          (taskMatched > 0
            ? ` ${taskMatched} task proposal(s) may repeat a task the client already has open (possibleMatches with target TASK, \`existing\` is the open task): check it with get_task, and if it covers the work, tell the user so the proposal is closed as already_done rather than approved. The approvals screen shows the open task's link too.`
            : "") +
          (tasksProposed ? ` A task proposal nobody decides within 14 days expires on its own and leaves the approvals screen.` : "") +
          (incomplete > 0
            ? ` WARNING: ${incomplete} item(s) are incomplete (incomplete): the review screen will not approve them as sent. Fix them first: each entry has the card's note (missing), why, and any suggested wording, which the reviewer can accept in one press. Otherwise tell the user what is missing; next time send the field filled in (interimStatement on a proposed APPROVAL_REQUIRED or THRESHOLD rule, verification on every AUTOMATED step, toResolve when not CONFIRMED).`
            : "");
        return toolJson(batches.length === 1 ? { ...batches[0], next } : { batches, next });
      } catch (err) {
        console.error("[mcp] propose_knowledge failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "lookup_contact",
    {
      title: "Look up a contact",
      description:
        "Who is behind one email address or phone number: their name, and for each of the user's clients whose file has them, their role there, relationship (client staff, provider, advisor...) and organization. Use it to know who wrote a message or who is on a call. It returns no other contact details and never a client the user cannot reach; an empty list means nobody in the user's clients' files has that address or number.",
      inputSchema: z.object({ query: z.string().describe("One email address or one phone number.") }),
      annotations: TOOL_ANNOTATIONS.lookup_contact,
    },
    async (args: { query: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const matches = await lookupContact(actor, args.query);
        return toolJson({ count: matches.length, matches });
      } catch (err) {
        console.error("[mcp] lookup_contact failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_processes",
    {
      title: "List a client's processes",
      description:
        "The client's processes (P1, P2...) and work guides, one line each: what it is for, how and when it runs, its owner, where it stands, whether it runs and why not, and a direct link. Retired processes are left out unless includeRetired. Use get_process for the steps. Sensitive processes, and restricted ones the user is not named on, are left out. " +
        FIELD_NOTES_SENTENCE,
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        includeRetired: z.boolean().optional().describe("Also list retired processes (status RETIRED)."),
      }),
      annotations: TOOL_ANNOTATIONS.list_processes,
    },
    async (args: { client: string; includeRetired?: boolean }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const processes = await mcpListProcesses(actor, client.value.id, { includeRetired: args.includeRetired });
        return toolJson(withFieldNotes({ client: client.value.name, count: processes.length, processes }, PROCESS_SUMMARY_NOTES));
      } catch (err) {
        console.error("[mcp] list_processes failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "get_process",
    {
      title: "Get a process and its procedure",
      description:
        "One of a client's processes in full: everything list_processes gives, plus the SLA, who executes it today, the approver, the external party, the exception playbook, the gaps, the approved procedure step by step, a version waiting for approval, what in it fails the client's rules today, the last five runs, and the open lessons people left when closing runs. Follow the approved procedure; a step marked as needing approval waits for a person. If the procedure fails a rule, say so before acting. " +
        FIELD_NOTES_SENTENCE,
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P3") or its title.'),
      }),
      annotations: TOOL_ANNOTATIONS.get_process,
    },
    async (args: { client: string; process: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id, includeRetired: true });
        if (!process.ok) return toolText(process.message);
        const detail = await mcpGetProcess(actor, client.value.id, process.id);
        if (!detail) return toolText(`No process "${args.process}" for ${client.value.name}.`);
        return toolJson(withFieldNotes(detail, GET_PROCESS_NOTES));
      } catch (err) {
        console.error("[mcp] get_process failed", err);
        return toolFailure(err);
      }
    }
  );

  // The procedure as a document (23.10.2026): Claude translates the
  // approved version to English, a manager approves it on the screen, and
  // only then can it be exported in English.
  const TRANSLATION_GUIDE =
    "Translate into clear, formal business English as used in SOC 2 policies: short declarative sentences, present tense, no marketing tone. Keep product, system and company names as they are (Google Workspace, Slack, Nextage). Write people's names in Latin letters as they would sign them, and give each Hebrew name in `names` its English form. Translate every field that has Hebrew; leave a field out only when the Hebrew is empty. Keep the steps in the same order and number. Do not add, drop or soften anything: the English must say exactly what the approved Hebrew says.";

  server.registerTool(
    "get_procedure_for_translation",
    {
      title: "Get a procedure to translate",
      description:
        "The approved version of a client's procedure, in Hebrew, in exactly the shape save_procedure_translation takes back, with the style guide. Use it when the user asks to translate a procedure (or prepare it in English for a client or an auditor). Draft the English, show it to the user, then save it.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P3") or its title.'),
      }),
      annotations: TOOL_ANNOTATIONS.get_procedure_for_translation,
    },
    async (args: { client: string; process: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        // includeHidden: translationSource refuses a sensitive or restricted process in its own words.
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id, includeHidden: true });
        if (!process.ok) return toolText(process.message);
        const source = await translationSource(actor, process.id);
        return toolJson({ client: client.value.name, ...source, guide: TRANSLATION_GUIDE });
      } catch (err) {
        console.error("[mcp] get_procedure_for_translation failed", err);
        return toolFailure(err);
      }
    }
  );

  const nullableText = z.string().nullable().optional();
  server.registerTool(
    "save_procedure_translation",
    {
      title: "Save a procedure's English translation",
      description:
        "Saves the English translation of a procedure's approved version as a draft; a manager approves it on the procedure's document page, and only an approved translation is exported. Pass the fields get_procedure_for_translation returned under `hebrew`, in English. Saving again replaces the draft. The answer lists what is still missing or still in Hebrew (`gaps`): fill those and save again until it is empty, then tell the user a manager needs to approve it and give the link.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P3") or its title.'),
        version: z.number().int().describe("The approved version number get_procedure_for_translation returned."),
        translation: z
          .object({
            title: z.string(),
            purpose: nullableText,
            scope: nullableText,
            definitions: nullableText,
            triggerText: nullableText,
            slaText: nullableText,
            owner: nullableText,
            backupOwner: nullableText,
            executor: nullableText,
            approver: nullableText,
            approvalText: nullableText,
            externalParty: nullableText,
            systems: z.array(z.object({ name: z.string(), permission: nullableText })).max(MAX_PROCEDURE_SYSTEMS).optional(),
            exceptionPlaybook: nullableText,
            relatedDocs: nullableText,
            steps: z.array(z.object({ title: z.string(), output: nullableText, verification: nullableText })).max(MAX_PROCEDURE_STEPS),
            highlights: nullableText,
            outputs: nullableText,
            changeNotes: z.record(z.string(), z.string()).optional().describe("Version number to its change note, in English."),
            names: z.record(z.string(), z.string()).optional().describe("Each Hebrew name to its English form."),
          })
          .describe("The English, field for field."),
      }),
      annotations: TOOL_ANNOTATIONS.save_procedure_translation,
    },
    async (args: { client: string; process: string; version: number; translation: unknown }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id });
        if (!process.ok) return toolText(process.message);
        const saved = await saveProcedureTranslation(actor, process.id, args.version, args.translation);
        return toolJson({
          saved: true,
          version: saved.version,
          gaps: saved.gaps,
          next: saved.gaps.length ? "Fill the gaps and save again." : "Complete. A manager approves it on the document page.",
          link: `${appBaseUrl()}/app/clients/${client.value.id}/processes/${process.id}/document?lang=en`,
        });
      } catch (err) {
        console.error("[mcp] save_procedure_translation failed", err);
        return toolFailure(err);
      }
    }
  );

  // 14.11.2026 (processes redesign, stage 3, "קלוד מנסח שלבים"): Claude's
  // draft of the steps of a process that has none. Saved as a draft
  // version, never approved here; a person edits it in the steps editor
  // and approves it.
  server.registerTool(
    "save_procedure_draft",
    {
      title: "Save a draft of a procedure's steps",
      description:
        "Saves Claude's draft of a client's process's steps as a draft version: it is not live until a person approves it in the steps editor. Read the process first (get_process), draft from its purpose, rhythm, executor and exception playbook, its open lessons and the client's file, show the user the draft, and save only after they said so. For a process that has steps, send the whole new list with `baseVersion`, the latest version you read (the draft's number when there is one, else the approved one): it saves a new draft version and is refused when someone saved since. A procedure with conditions (get_process shows `flow`) is edited in the steps editor. Never invent an approver, a system or an amount the file does not state: `approver` is a person at Ankora on the client or a contact in the client's file, by name; `systems` are names in the client's system map. Answers with `link`, the steps editor: give it to the user.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P3") or its title.'),
        steps: z
          .array(
            z.object({
              title: z.string().describe("What is done, in one sentence, in Hebrew."),
              mode: z.enum(["MANUAL", "ASSISTED", "AUTOMATED"]).optional().describe("MANUAL by a person, ASSISTED Claude prepares and a person checks, AUTOMATED runs by itself."),
              offsetBusinessDays: z.number().int().min(-60).max(60).nullable().optional().describe("The business day from the run's date."),
              evidence: z.string().nullable().optional().describe("How we know it was done."),
              output: z.string().nullable().optional().describe("What the step produces."),
              verification: z.string().nullable().optional().describe("How a person verifies an AUTOMATED step happened. Required for AUTOMATED."),
              approver: z.string().nullable().optional().describe("Who approves the step, by name: a person at Ankora on this client, or a contact in the client's file. The step then waits for that approval."),
              requiresApproval: z.boolean().optional().describe("The step needs an approval and nobody is named yet. Implied by approver."),
              systems: z.array(z.string()).max(10).optional().describe("Names of systems in the client's system map the step uses."),
              actions: z.array(z.enum(ACTION_TAGS)).max(8).optional().describe("What kind of action it is (a payment, a message to the client...): decides which of Ankora's checks apply."),
              amountMax: z.number().min(0).nullable().optional().describe("The most money the step moves, in the currency."),
              currency: z.string().length(3).nullable().optional().describe("ISO currency of amountMax, e.g. ILS or USD."),
              channel: z.enum(CHANNELS).nullable().optional().describe("How the step reaches someone."),
            })
          )
          .min(1)
          .max(MAX_DRAFT_STEPS),
        baseVersion: z.number().int().min(0).optional().describe("For a process that has steps: the latest version you read with get_process."),
        changeNote: z.string().max(500).optional().describe("What changed and why, in Hebrew, for the person who approves it."),
      }),
      annotations: TOOL_ANNOTATIONS.save_procedure_draft,
    },
    async (args: { client: string; process: string; steps: DraftStepArg[]; baseVersion?: number; changeNote?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id });
        if (!process.ok) return toolText(process.message);
        const steps = await draftSteps(actor, client.value.id, args.steps);
        if (!steps.ok) return toolText(steps.message);
        const saved = await saveProcedureDraft(actor, process.id, steps.steps, { baseVersion: args.baseVersion, changeNote: args.changeNote });
        return toolJson({
          saved: true,
          version: saved.version,
          steps: saved.steps,
          next: "A draft. The user edits it and approves it in the steps editor.",
          link: `${appBaseUrl()}/app/clients/${client.value.id}/processes/${process.id}/steps`,
        });
      } catch (err) {
        // Said to Claude as it is: the process has steps, or the draft is empty.
        if (err instanceof DomainError) return toolText(err.message);
        console.error("[mcp] save_procedure_draft failed", err);
        return toolFailure(err);
      }
    }
  );

  // 14.11.2026 (processes redesign, stage 4, "להכין לביקורת"): Claude's
  // drafting of what an audited client's procedure lacks. Never approved
  // here; a person approves the new version on the process's page.
  server.registerTool(
    "save_procedure_audit_draft",
    {
      title: "Save a procedure's preparation for an audit",
      description:
        "For a client with audit requirements: saves what Claude drafted for a procedure's audit. `evidence` (how we know each step was done, by step number) goes into a new draft version of the procedure, approved by a person; a step that has it already is left as it is, and the steps themselves never change. `scope`, `controlRefs` and `classification` are written only where the process has none, and reach the document with the next approval. Read the process first (get_process) and the client's file, draft from them, show the user, and save only after they said so. Never invent a control or evidence the file does not support. Answers with `link`, the process's page: give it to the user.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P3") or its title.'),
        scope: z.string().nullable().optional().describe("Whom and what the procedure covers, in Hebrew."),
        controlRefs: z.array(z.string()).max(30).nullable().optional().describe('Controls of the client\'s standard, e.g. ["CC6.2", "CC6.3"].'),
        classification: z.enum(["PUBLIC", "INTERNAL", "CONFIDENTIAL"]).nullable().optional().describe("How the procedure document is classified."),
        evidence: z
          .array(z.object({ step: z.number().int().min(1).max(40), text: z.string().describe("How we know the step was done, in one sentence, in Hebrew.") }))
          .max(40)
          .optional(),
      }),
      annotations: TOOL_ANNOTATIONS.save_procedure_audit_draft,
    },
    async (
      args: { client: string; process: string; scope?: string | null; controlRefs?: string[] | null; classification?: "PUBLIC" | "INTERNAL" | "CONFIDENTIAL" | null; evidence?: { step: number; text: string }[] },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id });
        if (!process.ok) return toolText(process.message);
        const saved = await saveAuditDraft(actor, process.id, { scope: args.scope, controlRefs: args.controlRefs, classification: args.classification, evidence: args.evidence });
        return toolJson({
          saved: true,
          draftVersion: saved.version,
          evidenceSteps: saved.evidenceSteps,
          scopeWritten: saved.scope,
          controlsWritten: saved.controls,
          classificationWritten: saved.classification,
          next: saved.version ? "A draft. A person approves it on the process's page." : "Nothing new to approve.",
          link: `${appBaseUrl()}/app/clients/${client.value.id}/processes/${process.id}`,
        });
      } catch (err) {
        if (err instanceof DomainError) return toolText(err.message);
        console.error("[mcp] save_procedure_audit_draft failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_policies",
    {
      title: "List the rules for a client",
      description:
        "The rules that bind work for a client. `ankora`: Ankora's own rules, the same for every client. `clientRules`: the client's rules as they apply today: the rule in force (for a proposed rule with an interim rule, the interim one applies until a manager approves), what the server checks against procedures, why, who must not be told, `dates` (the day it starts to bind and its review date; a rule that starts later does not bind yet), and approved exceptions with their end date. Follow them when preparing anything for the client; when a rule forbids what the user asks, say so and suggest requesting an exception. Sensitive rules, and restricted ones the user is not named on, are left out.",
      inputSchema: z.object({ client: z.string().describe("Client name, as the user said it.") }),
      annotations: TOOL_ANNOTATIONS.list_policies,
    },
    async (args: { client: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        return toolJson({ client: client.value.name, ...(await mcpListPolicies(actor, client.value.id)) });
      } catch (err) {
        console.error("[mcp] list_policies failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "start_process",
    {
      title: "Start a run of a process",
      description:
        "Opens a run of one of a client's processes (get_client_file lists them as P1, P2... in section 7.4): a task with the approved procedure's steps, each due on its business day, assigned to the process's owner. Use it when something happened that the process answers (an employee's trip, a request) or when the user asks. Confirm the process and the date with the user first: every call for a new day opens another run. One run per process per day: when the day already has an unfinished run, no second one is opened and the answer is that run, with alreadyOpen true. A process without an approved procedure, a paused one, or an ongoing one cannot be started.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P3") or its title.'),
        date: z.string().describe("The day the run is for, YYYY-MM-DD."),
      }),
      annotations: TOOL_ANNOTATIONS.start_process,
    },
    async (args: { client: string; process: string; date: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) return toolText("date must be YYYY-MM-DD.");
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id });
        if (!process.ok) return toolText(process.message);
        const run = await startProcessRun(actor, process.id, new Date(`${args.date}T00:00:00Z`));
        return toolJson({ taskId: run.id, title: run.title, link: `${appBaseUrl()}/app/tasks/${run.id}` });
      } catch (err) {
        // One run a day (3.11.2026): the run already open for that day is
        // the answer, not a failure.
        if (err instanceof SameDayRunError) {
          const { id, title } = err.existing;
          return toolJson({ alreadyOpen: true, taskId: id, title, link: `${appBaseUrl()}/app/tasks/${id}`, message: err.message });
        }
        console.error("[mcp] start_process failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "record_run_lesson",
    {
      title: "Record what a run taught about its procedure",
      description: `For a run of a process that is done (a task opened from the process), the answer to "${LESSON_QUESTION}": what in the procedure was wrong or missing, in the user's words, or \`nothing\` true when it held. It goes to the process's owner, who decides whether it goes into the next version; it changes no procedure by itself. One answer per run. Only after the user confirms the wording.`,
      inputSchema: z.object({
        ...TASK_ARGS,
        lesson: z.string().max(2000).optional().describe("What in the procedure was wrong or missing."),
        nothing: z.boolean().optional().describe("True when the procedure held and there is nothing to change."),
      }),
      annotations: TOOL_ANNOTATIONS.record_run_lesson,
    },
    async (args: { task?: string; taskId?: string; client?: string; lesson?: string; nothing?: boolean }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        if (!args.nothing && !args.lesson?.trim()) return toolText("Pass `lesson` with what was wrong or missing, or `nothing: true`.");
        if (args.nothing && args.lesson?.trim()) return toolText("Pass either `lesson` or `nothing: true`, not both.");
        const task = await findTask(actor, { ...args, includeDone: true });
        if (!task.ok) return toolText(task.message);
        const lesson = await recordRunLesson(actor, task.value.id, args.nothing ? null : args.lesson!);
        return toolJson({ recorded: lesson.status === "OPEN" ? "lesson" : "nothing", next: lesson.status === "OPEN" ? "The process's owner will see it on the client's processes screen." : null });
      } catch (err) {
        console.error("[mcp] record_run_lesson failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "list_my_routines",
    {
      title: "List my routine",
      description:
        "The ongoing processes the user owns or backs up, across their clients: what each one is, how often it is checked and what is checked, when the next check is due (OVERDUE, DUE today, or LATER), and the steps of its approved procedure. Ongoing processes open no tasks, so this is where that work is. Use it when the user asks what is on their routine, or before recording a check.",
      inputSchema: z.object({}),
      annotations: TOOL_ANNOTATIONS.list_my_routines,
    },
    async (_args: Record<string, never>, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        // 28.10.2026: nothing of a "בלי AI" client is listed.
        const listed = await listMyRoutines(actor);
        const marked = await aiExcludedClientIds(listed.map((r) => r.clientId));
        const routines = listed.filter((r) => !marked.has(r.clientId));
        return toolJson({
          count: routines.length,
          routines: routines.map((r) => ({
            client: r.clientName,
            process: `${r.code} ${r.title}`,
            check: r.checkEvery ? `${r.checkEvery}${r.checkText ? `: ${r.checkText}` : ""}` : null,
            lastChecked: r.lastCheckedAt ? localDateKey(r.lastCheckedAt, TIMEZONE) : null,
            nextCheck: r.dueKey,
            state: r.state,
            asBackup: r.asBackup,
            steps: r.steps,
          })),
        });
      } catch (err) {
        console.error("[mcp] list_my_routines failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "record_process_check",
    {
      title: "Record a check of an ongoing process",
      description:
        "Writes down that the user checked one of a client's ongoing processes, and what they found. outcome OK: a line in the process's history, nothing else. outcome ISSUE: say what was found in note (required); it also opens a task for the user, due today, with the note. Confirm the outcome and the note with the user first: every call is another check, and an issue is another task. Only an ongoing process that is not paused or retired can be checked.",
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P5") or its title.'),
        outcome: z.enum(["OK", "ISSUE"]),
        note: z.string().optional().describe("What was found. Required for ISSUE."),
      }),
      annotations: TOOL_ANNOTATIONS.record_process_check,
    },
    async (args: { client: string; process: string; outcome: "OK" | "ISSUE"; note?: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id });
        if (!process.ok) return toolText(process.message);
        const { check, task } = await recordProcessCheck(actor, process.id, { outcome: args.outcome, note: args.note ?? null });
        return toolJson({
          checkId: check.id,
          outcome: check.outcome,
          task: task ? { taskId: task.id, title: task.title, link: `${appBaseUrl()}/app/tasks/${task.id}` } : null,
        });
      } catch (err) {
        console.error("[mcp] record_process_check failed", err);
        return toolFailure(err);
      }
    }
  );

  // 31.10.2026: the stranger test (lib/stranger-test.ts). Claude walks a
  // procedure as someone who has never run it, records where it would get
  // stuck, then asks the user and records each answer straight into the
  // client's file.
  server.registerTool(
    "record_stranger_test",
    {
      title: "Record a stranger test of a process",
      description: [
        "The stranger test: could someone who has never done this process run it tomorrow, from what Ankora has written down?",
        "Before calling: read the process (get_process: steps, open lessons, the questions already answered), the client's file (get_client_file, or get_client_changes if read in this conversation), and the documents that matter (list_documents). Then walk every step as a stranger: what do I do, where, with what input, how do I know it is done, who do I ask. Wherever you would get stuck, that is a question.",
        "Do not ask what the file or the procedure already answers, and do not ask for documentation for its own sake: only what would stop or slow a real run. severity: BLOCKER (cannot go on without it), SLOWS (can go on, slowly or by asking), IMPROVES (nothing waits on it). askWho: ANKORA (the owner or the account manager knows) or CLIENT (only the client or their supplier knows). step: the step it is about, or omit for the process as a whole.",
        "The questions of the previous test that were not answered are replaced by these. After recording, ask the user the questions one at a time, BLOCKER first, and record each answer with answer_stranger_question.",
      ].join(" "),
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        process: z.string().describe('The process code ("P2") or its title.'),
        summary: z.string().max(2000).optional().describe("One or two sentences: could a stranger run it, and what stops them."),
        questions: z
          .array(
            z.object({
              step: z.number().int().optional(),
              severity: z.enum(["BLOCKER", "SLOWS", "IMPROVES"]),
              askWho: z.enum(["ANKORA", "CLIENT"]),
              question: z.string().max(1000).describe("In Hebrew, as you would ask the person."),
            })
          )
          .max(40),
      }),
      annotations: TOOL_ANNOTATIONS.record_stranger_test,
    },
    async (
      args: { client: string; process: string; summary?: string; questions: { step?: number; severity: "BLOCKER" | "SLOWS" | "IMPROVES"; askWho: "ANKORA" | "CLIENT"; question: string }[] },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const process = await resolveProcess(client.value, args.process, { actorId: actor.id });
        if (!process.ok) return toolText(process.message);
        const test = await recordStrangerTest(actor, process.id, { summary: args.summary ?? null, questions: args.questions });
        const order = { BLOCKER: 0, SLOWS: 1, IMPROVES: 2 } as const;
        return toolJson({
          testId: test.id,
          version: test.version,
          readiness: strangerLine({ at: test.createdAt, open: test.questions.length, blockers: test.questions.filter((q) => q.severity === "BLOCKER").length, answered: 0 }),
          ask: [...test.questions]
            .sort((a, b) => order[a.severity] - order[b.severity])
            .map((q) => ({ questionId: q.id, step: q.step, severity: STRANGER_SEVERITY_LABELS[q.severity], askWho: STRANGER_ASK_WHO_LABELS[q.askWho], question: q.question })),
          next: "Ask the user these one at a time, BLOCKER first, and record each answer with answer_stranger_question.",
        });
      } catch (err) {
        console.error("[mcp] record_stranger_test failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "answer_stranger_question",
    {
      title: "Record the answer to a stranger-test question",
      description: [
        "Records the user's answer to one question of a stranger test (record_stranger_test, or the open questions in get_process). The answer goes straight into the client's file as a confirmed fact, sourced to the person who answered: no proposal and no approval round. Write `answer` as a fact that stands on its own in the file, in Hebrew, in the user's words; the process code and step are added for you. `kind`: what it is in the file (NOTE by default; REQUIREMENT, PREFERENCE, LOCATION for where something lives, FINANCE, SCOPE_IN, SCOPE_OUT). `toldBy`: who said it, when the user is relaying someone (the client, a supplier).",
        'When the answer changes one of the client\'s rules (list_policies), STOP before calling and ask the user, in these words: "זה משנה את הכלל <title> מ-<what it says now> ל-<what it would say>. אתה מאשר את השינוי?". Only on a clear yes, pass `ruleChange` with `userConfirmed: true`: the rule is changed and approved at once, its old version kept in its history. Only a manager or the client\'s account manager can; anyone else gets an error, and the answer is then recorded without `ruleChange`. On a no, record the answer without `ruleChange`.',
        "`notRelevant: true` closes a question that does not apply; nothing goes into the file.",
      ].join(" "),
      inputSchema: z.object({
        client: z.string().describe("Client name, as the user said it."),
        questionId: z.string().describe("The question's id, from record_stranger_test or get_process."),
        answer: z.string().max(2000).optional(),
        kind: z.enum(["NOTE", "REQUIREMENT", "PREFERENCE", "LOCATION", "FINANCE", "SCOPE_IN", "SCOPE_OUT"]).optional(),
        toldBy: z.string().max(200).optional(),
        notRelevant: z.boolean().optional(),
        ruleChange: z
          .object({
            rule: z.string().describe("The rule's id or its exact title, from list_policies."),
            newStatement: z.string().max(2000).describe("What the rule says from now on."),
            userConfirmed: z.boolean().describe("True only after the user said yes to the change, in this conversation."),
          })
          .optional(),
      }),
      annotations: TOOL_ANNOTATIONS.answer_stranger_question,
    },
    async (
      args: {
        client: string;
        questionId: string;
        answer?: string;
        kind?: AnswerFactKind;
        toldBy?: string;
        notRelevant?: boolean;
        ruleChange?: { rule: string; newStatement: string; userConfirmed: boolean };
      },
      ctx: ServerContext
    ) => {
      try {
        const actor = actorOf(ctx);
        const client = await lookupClient(actor, args.client);
        if (!client.ok) return toolText(client.message);
        const question = await prisma.processStrangerQuestion.findFirst({ where: { id: args.questionId, clientId: client.value.id }, select: { id: true } });
        if (!question) return toolText(`No stranger-test question ${args.questionId} for ${client.value.name}. Read get_process for the open questions.`);
        let ruleChange = null;
        if (args.ruleChange) {
          if (!args.ruleChange.userConfirmed) return toolText(RULE_CHANGE_NEEDS_YES);
          const q = args.ruleChange.rule.trim();
          const rules = (await prisma.clientPolicy.findMany({ where: { clientId: client.value.id, deletedAt: null, status: { not: "RETIRED" }, OR: [{ id: q }, { title: q }] } })).filter((r) => canSendToAi(r, actor.id));
          if (rules.length !== 1) return toolText(rules.length ? `"${q}" matches several rules. Pass the rule's id from list_policies.` : `No rule "${q}" for ${client.value.name}. Read list_policies for the rules and their ids.`);
          ruleChange = { policyId: rules[0].id, statement: args.ruleChange.newStatement, userConfirmed: true };
        }
        const r = await answerStrangerQuestion(actor, question.id, {
          answer: args.answer ?? null,
          kind: args.kind ?? null,
          toldBy: args.toldBy ?? null,
          notRelevant: args.notRelevant ?? false,
          ruleChange,
        });
        return toolJson({
          recorded: args.notRelevant ? "not relevant" : r.policyId ? "rule changed and approved" : "in the client's file",
          factId: r.factId,
          ruleId: r.policyId,
        });
      } catch (err) {
        console.error("[mcp] answer_stranger_question failed", err);
        return toolFailure(err);
      }
    }
  );

  server.registerTool(
    "get_extraction_brief",
    {
      title: "Get the extraction brief",
      description: [
        "Everything an extraction run needs before reading a meeting: Ankora's approved extraction guidance (follow it), the user's clients with the email domains that identify their meetings and each client's own data-handling rules, and the Fireflies recordings already turned into proposals in the last 30 days (skip those). `communications` says how to extract from the stored WhatsApp conversations and recorded calls, and what of them was already read.",
        "A client's `dataHandlingRules` bind every item proposed for that client, on top of Ankora's guidance: what they do not allow is not proposed at all. A rule marked as an interim rule applies as written until its proposed rule is approved.",
        "Matching a meeting to a client: a participant from a CLIENT domain decides it. A PARTNER domain decides it only when that partner appears under one client; if it appears under several, decide from the title and content and say why in the batch note. A meeting about several clients is split: each item goes to its own client's batch. A meeting with no client participant and no client named is internal: skip it.",
      ].join(" "),
      inputSchema: z.object({}),
      annotations: TOOL_ANNOTATIONS.get_extraction_brief,
    },
    async (_args: Record<string, never>, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        return toolJson(await extractionBrief(actor));
      } catch (err) {
        console.error("[mcp] get_extraction_brief failed", err);
        return toolFailure(err);
      }
    }
  );

  // 14.11.2026: a new version of the extraction guide, proposed from
  // Claude. The same proposeGuide the screen's "הצעת גרסה" calls, so every
  // rule of the domain holds (not empty, not too long, no secret, anyone
  // on the staff proposes). Approving stays with an admin: the guide is
  // what every extraction follows from then on, and that is a person's
  // decision.
  server.registerTool(
    "propose_extraction_guide_version",
    {
      title: "Propose a version of the extraction guide",
      description: [
        "Proposes a new version of Ankora's extraction guide (the rules get_extraction_brief returns under `guide`) as a pending draft, exactly as \"הצעת גרסה\" on the extraction guide screen does. Pass either `rules`, the whole new list, or `addRules`, rules to add to the version in use, with `afterRule` for where (the rule number to add after, counted from 1; 0 puts them first; omitted, at the end). Always a one-line `reason`: what changes and why.",
        "This tool never approves. Nothing changes in what extractions follow until an Ankora admin approves the draft: the guide is what every extraction follows from then on, and changing it needs a person. Give the user the `url` and say it waits for an admin's approval.",
        "Returns the draft's `draftId`, `version`, the full `rules` as proposed and `url` (the extraction guide screen, where drafts are listed). `otherDrafts` lists drafts already waiting; approving one older than another that was approved first is refused, so mention them to the user. Before calling, show the user the rules you will propose and call only after they said so.",
      ].join(" "),
      inputSchema: z.object({
        rules: z.array(z.string().max(2000)).min(1).max(MAX_GUIDE_RULES).optional().describe("The whole new list of rules, one rule per item. Use this or addRules."),
        addRules: z.array(z.string().max(2000)).min(1).max(MAX_GUIDE_RULES).optional().describe("Rules to add to the version in use, one per item. Use this or rules."),
        afterRule: z.number().int().min(0).optional().describe("With addRules: the rule number (from 1, as get_extraction_brief lists them) to add after; 0 adds them first. Omitted: at the end."),
        reason: z.string().min(1).max(500).describe("What changes and why, in one line. Shown with the draft to whoever approves it."),
      }),
      annotations: TOOL_ANNOTATIONS.propose_extraction_guide_version,
    },
    async (args: { rules?: string[]; addRules?: string[]; afterRule?: number; reason: string }, ctx: ServerContext) => {
      try {
        const actor = actorOf(ctx);
        const reason = oneLine(args.reason);
        if (!reason) return toolText("`reason` is empty. Ask the user what the change is for, in a line. Nothing was proposed.");
        const inUse = await currentGuide();
        const current = inUse ? guideLines(inUse.body) : DEFAULT_EXTRACTION_GUIDE_LINES;
        const built = buildGuideRules(current, args);
        if (!built.ok) return toolText(built.message);
        if (sameRules(built.rules, current)) return toolText("These rules are the version in use, word for word. Nothing was proposed.");
        const row = await proposeGuide(actor, { body: built.rules.join("\n"), note: reason });
        const others = await prisma.extractionGuide.findMany({
          where: { state: "DRAFT", id: { not: row.id }, version: { gt: inUse?.version ?? 0 } },
          orderBy: { version: "asc" },
          select: { version: true, note: true },
        });
        return toolJson({
          proposed: true,
          state: "pending: waits for an Ankora admin to approve it",
          draftId: row.id,
          version: row.version,
          basedOnVersion: inUse?.version ?? null,
          reason: row.note,
          rules: guideLines(row.body),
          otherDrafts: others.map((o) => ({ version: o.version, reason: o.note })),
          url: appUrl(appBaseUrl(), "/app/extraction-guide"),
        });
      } catch (err) {
        console.error("[mcp] propose_extraction_guide_version failed", err);
        return toolFailure(err);
      }
    }
  );
}
