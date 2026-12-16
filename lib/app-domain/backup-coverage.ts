/// Which tables the nightly backup carries, and which it deliberately
/// does not.
///
/// This file exists because the first version of the nightly dump
/// hand-listed six Prisma models inside `dumpCoreTables()`. The schema
/// had thirty-six. Nothing was wrong with the six that were there; the
/// problem was that the list could not tell anyone it had fallen
/// behind, and it had - `BillingPolicy` (rounding rules), and
/// `HourBankAdjustment` (every manual correction to a client's balance,
/// and its reason) were both missing, which means the dump could not
/// actually deliver the thing its own header comment promised: enough
/// data to reconstruct "who is owed what".
///
/// So coverage is now a decision per model, recorded here, and
/// `tests/unit/backup-coverage.test.ts` reads `prisma/schema.prisma`
/// and fails if a model exists that this file does not mention. Adding
/// a model to the schema without deciding what the backup does with it
/// is a build failure, not a silent gap discovered during a restore.
///
/// Two rules that are easy to get wrong, both of them load-bearing:
///
///   1. **Soft-deleted rows are dumped.** Every other query in this
///      product filters `deletedAt: null`, and the old dump did too.
///      A backup must not: a live `TimeEntry` can point at a
///      soft-deleted `Client`, so dropping that client turns the
///      restore into a foreign-key violation. "Deleted" is an
///      application-layer meaning; referential integrity is not.
///   2. **Skipping is a decision with a recovery path,** not an
///      omission. Every SKIP below says how the thing it leaves out is
///      regained after a restore. If that sentence cannot be written,
///      the table belongs in the dump.

export type BackupCoverage =
  | {
      decision: "DUMP";
      table: string;
      /// Columns whose real value is never read out of the database and
      /// never reaches the dump. The map gives what is written in its
      /// place, because a redacted column still has to satisfy the
      /// schema: `users.passwordHash` is NOT NULL, so redacting it to
      /// null produces a dump that cannot be restored at all. That is
      /// not a hypothetical - it is what
      /// tests/integration/backup-restore-roundtrip.test.ts caught on
      /// its first run against a real database.
      redact?: Readonly<Record<string, string | null>>;
      reason: string;
    }
  | {
      decision: "SKIP";
      table: string;
      reason: string;
      /// How this data is regained after a restore. Required, on
      /// purpose: see rule 2 above.
      recovery: string;
    };

/// What `users.passwordHash` carries in the dump instead of the hash.
///
/// Deliberately not a valid bcrypt string: `bcrypt.compare` returns
/// false for it rather than throwing (verified against this repo's
/// bcryptjs), so a restored account fails closed at sign-in and its
/// owner goes through the existing forgot-password flow. Anything that
/// looked like a real hash would invite someone to try to crack it.
export const REDACTED_PASSWORD_HASH = "REDACTED-IN-BACKUP-PASSWORD-RESET-REQUIRED";

const CREDENTIAL_TABLE_RECOVERY =
  "Re-issued through the flow that creates it in the first place. Restoring a hashed credential would restore a session or a token that nobody can produce the plaintext for anyway.";

export const BACKUP_COVERAGE: Readonly<Record<string, BackupCoverage>> = {
  // ---- Identity and access -------------------------------------------------
  User: {
    decision: "DUMP",
    table: "users",
    // passwordHash is a bcrypt hash, not a plaintext secret, and dumping
    // it would still be wrong: this file travels to Google Drive and to
    // two inboxes, both outside the database's access boundary. A
    // restored user resets through the existing PasswordResetToken flow
    // (lib/app-domain/auth.ts), which is a supported path, not a gap.
    // `tokenVersion` IS dumped: it is a counter, and restoring it too
    // low would re-validate sessions that were deliberately revoked.
    redact: { passwordHash: REDACTED_PASSWORD_HASH },
    reason: "Every employee account, role and status. Without it there is nobody to attribute any restored row to.",
  },
  ClientUser: {
    decision: "DUMP",
    table: "client_users",
    reason: "Portal identities. Without it clients cannot reach their own portal after a restore.",
  },
  UserClientAccess: {
    decision: "DUMP",
    table: "user_client_access",
    reason: "Who may see which client. Rebuilding this by memory is how a restore becomes a privacy incident.",
  },

  // ---- Core business objects -----------------------------------------------
  Client: { decision: "DUMP", table: "clients", reason: "The customer list, all statuses, including archived." },
  Category: { decision: "DUMP", table: "categories", reason: "Every time entry and task points at one." },
  Task: { decision: "DUMP", table: "tasks", reason: "The work itself, subtasks included (tasks.parentId is restored parent-first)." },
  TaskComment: { decision: "DUMP", table: "task_comments", reason: "The conversation on a task is part of the task; it exists nowhere else." },
  TaskPortalNote: { decision: "DUMP", table: "task_portal_notes", reason: "The lines a client reads under a task on their portal (4.11.2026). Written by hand; they exist nowhere else." },
  TaskPlan: { decision: "DUMP", table: "task_plans", reason: "Every version of a task's work plan, and who approved it. Written by a person and Claude together; it exists nowhere else." },
  VendorDetection: { decision: "DUMP", table: "vendor_detections", reason: "P8: which tasks were asked about as a new vendor, and who decided. Without it every past task would be asked about again." },
  TimeEntry: { decision: "DUMP", table: "time_entries", reason: "The billable record. This is the row the business is built on." },
  ClientDocument: {
    decision: "DUMP",
    table: "client_documents",
    // The bytes live in Google Drive; what lives only here is the
    // mapping from a client and a task to driveFileId. Lose it and the
    // Drive folder is a pile of files with no owner.
    reason: "The mapping from client and task to the Drive file id. The file bytes are in Drive, the meaning is here.",
  },

  // ---- Money ---------------------------------------------------------------
  BillingPolicy: {
    decision: "DUMP",
    table: "billing_policies",
    // Missing from the original six. Restoring time entries without it
    // means recomputing billable minutes under default rounding, which
    // silently produces invoices that differ from the ones already sent.
    reason: "Rounding, minimum and increment per client. Restored time entries without it bill differently than they originally did.",
  },
  HourBank: { decision: "DUMP", table: "hour_banks", reason: "Purchased and consumed minutes per cycle or prepaid package (kind)." },
  HourBankAdjustment: {
    decision: "DUMP",
    table: "hour_bank_adjustments",
    // Also missing from the original six, and the more damaging of the
    // two: HourBank carries the balance, this carries how the balance
    // got there. Without it a recalculation after a restore produces a
    // different number and nobody can explain the difference to a client.
    reason: "Every manual correction to a balance, with its reason and its author. The audit answer to 'why does this client have these minutes'.",
  },

  // ---- Commitments, alerts, reporting --------------------------------------
  AlertRule: { decision: "DUMP", table: "alert_rules", reason: "Configuration a human wrote; nothing regenerates it." },
  ReportSchedule: { decision: "DUMP", table: "report_schedules", reason: "Configuration a human wrote; nothing regenerates it." },
  ImportantDate: { decision: "DUMP", table: "important_dates", reason: "Commitments to clients, the product's own promise surface." },
  // Org brain, phase 2 (13.10.2026): the client file's people.
  Organization: { decision: "DUMP", table: "organizations", reason: "The firms around each client, written once for all of them. Typed by people; exists nowhere else." },
  Person: { decision: "DUMP", table: "persons", reason: "Names, emails and phones of the people in client files. Typed by people; exists nowhere else." },
  ClientContact: { decision: "DUMP", table: "client_contacts", reason: "Who each person is to each client, and what is known about them. The client file itself." },
  ClientOrganization: { decision: "DUMP", table: "client_organizations", reason: "What each firm does for each client and what it costs. The client file itself." },
  ClientSource: { decision: "DUMP", table: "client_sources", reason: "The source register every item in the client file cites. Without it the codes mean nothing." },
  RequestType: { decision: "DUMP", table: "request_types", reason: "What comes in from whom and how it is answered. Typed by people." },
  Process: { decision: "DUMP", table: "processes", reason: "The client's recurring processes: owner, trigger, SLA, systems, approvals and handover status. Typed by people." },
  ProcessCheck: { decision: "DUMP", table: "process_checks", reason: "Each check of an ongoing process: who looked, what they found, and the task an issue opened." },
  ProcessStart: { decision: "DUMP", table: "process_starts", reason: "What starts each process and the schedule rule its dates are made from, set by a person in the rhythm editor; nothing regenerates it." },
  ProcessLesson: { decision: "DUMP", table: "process_lessons", reason: "What the person who closed a run said about the procedure, and whether it went into the next version." },
  CommsChannel: { decision: "DUMP", table: "comms_channels", reason: "Which WhatsApp numbers are stored, whose they are and who never sees them." },
  CommsLineOwner: { decision: "DUMP", table: "comms_line_owners", reason: "Whose Aloha line is whose, set by a person in the app; nothing regenerates it." },
  CommsConversation: { decision: "DUMP", table: "comms_conversations", reason: "Each stored WhatsApp conversation: the other number and its name." },
  CommsMessage: { decision: "DUMP", table: "comms_messages", reason: "The stored WhatsApp messages. Unipile keeps no history we can rely on, so this is the only copy." },
  CommsAttachment: { decision: "DUMP", table: "comms_attachments", reason: "What each message carried, and where a voice message's audio sits in Drive." },
  CommsBlock: { decision: "DUMP", table: "comms_blocks", reason: "The block list: who asked, who decided. Evidence of what was deliberately not kept." },
  CommsRecheckChat: { decision: "DUMP", table: "comms_recheck_chats", reason: "Which chats lost an incoming WhatsApp message and wait for the nightly run to read them again. Lost, those messages would stay missing from the client's file." },
  CommsReadChat: { decision: "SKIP", table: "comms_read_chats", reason: "Which chats the WhatsApp history load read and found nothing to keep in. Bookkeeping for the nightly run, not business data.", recovery: "Regained by the nightly history load: it reads those chats once more after a restore and records them again." },
  // "התיבות שלי" (27.11.2026).
  MailChannel: { decision: "DUMP", table: "mail_channels", reason: "Which mailboxes are scanned, whose they are, whose client's, and whether extraction is allowed." },
  MailBlock: { decision: "DUMP", table: "mail_blocks", reason: "The \"do not read\" list: who asked, who decided. Evidence of what was deliberately not read." },
  MailThread: { decision: "DUMP", table: "mail_threads", reason: "Which threads with clients were recorded (who and when, no content), so replies to tasks are not lost after a restore." },
  TaskMailWait: { decision: "DUMP", table: "task_mail_waits", reason: "Which tasks wait for which email reply, the reminder, and the reply that came: the work state of those tasks." },
  CallRecording: { decision: "DUMP", table: "call_recordings", reason: "The Aloha line's calls: numbers, direction, time and where the audio sits in Drive. The audio itself is in Drive, not here." },
  SystemIssue: { decision: "DUMP", table: "system_issues", reason: "Failures the system hit, how often, and what people noted about them. Not reproducible after a restore: the failures have already happened." },
  CronRun: { decision: "SKIP", table: "cron_runs", reason: "One row per run of each nightly job. Operational history, not business data.", recovery: "Not regained: new runs start writing rows again the first night after a restore." },
  DriveFileDeletion: { decision: "DUMP", table: "drive_file_deletions", reason: "Drive files whose rows were deleted (retention, a block, the end of an engagement) and that Drive refused to remove. Only the file id and why; without it the audio stays in Drive with nothing that can find it." },
  CallRecordingSkip: { decision: "DUMP", table: "call_recording_skips", reason: "Recording emails deliberately not stored because the number is blocked. Only the email id; without it the nightly reconcile would store them again." },
  Transcript: { decision: "DUMP", table: "transcripts", reason: "The text of each call recording, transcribed once at a cost. Cannot be produced again once the audio is removed after 12 months." },
  ProcessStrangerTest: { decision: "DUMP", table: "process_stranger_tests", reason: "Each stranger test of a procedure: who ran it, on which version, and where its answers are sourced." },
  ProcessStrangerQuestion: { decision: "DUMP", table: "process_stranger_questions", reason: "Where a stranger would get stuck in a procedure, and what people answered. Typed by people and Claude." },
  ProcessVersion: { decision: "DUMP", table: "process_versions", reason: "Every version of every procedure, and who approved it. A run is opened from the approved one." },
  EmployeeAgreement: { decision: "DUMP", table: "employee_agreements", reason: "Every signed confidentiality undertaking and deletion declaration: who, which version, when, from where, and the hash of the text. Evidence that cannot be typed again." },
  PolicyException: { decision: "DUMP", table: "policy_exceptions", reason: "Every exception to a client's rules: what, why, until when, who asked and who approved. The audit answer to 'why was the rule broken'." },
  ClientPolicy: { decision: "DUMP", table: "client_policies", reason: "The client's own rules, who approved them and every version's status. Typed by people; binds the work." },
  ClientNarrative: { decision: "DUMP", table: "client_narratives", reason: "The client file's free text and every earlier version of it." },
  ExtractionGuide: { decision: "DUMP", table: "extraction_guides", reason: "Every version of the extraction guidance, and who proposed and approved it." },
  Agent: { decision: "DUMP", table: "agents", reason: "Every agent the team runs on Claude: what it is for and who owns it." },
  AgentCategory: { decision: "DUMP", table: "agent_categories", reason: "The categories the agents screen filters and groups by, as a manager set them; the agents point at these ids." },
  AgentVersion: { decision: "DUMP", table: "agent_versions", reason: "Every version of every agent's instructions, and who wrote and approved it." },
  AgentClientAddition: { decision: "DUMP", table: "agent_client_additions", reason: "Every version of every client's addition to an agent, and who wrote and approved it." },
  AgentClientValue: { decision: "DUMP", table: "agent_client_values", reason: "Per-client values agents run with (signatures, recipients): typed once, nowhere else." },
  SharedBlock: { decision: "DUMP", table: "shared_blocks", reason: "The library of blocks many agents share, by key." },
  SharedBlockVersion: { decision: "DUMP", table: "shared_block_versions", reason: "Every version of every library block, and who wrote and approved it." },
  AgentLesson: { decision: "DUMP", table: "agent_lessons", reason: "What agents learned in runs and proposed to change, and what a person decided." },
  AgentRun: { decision: "DUMP", table: "agent_runs", reason: "How each agent run ended, as the agent reported it: the only record that a scheduled agent ran at all." },
  AgentInstallation: { decision: "DUMP", table: "agent_installations", reason: "Who runs which agent, where and on which version; the bootstrap texts point at these ids." },
  KnowledgeBatch: { decision: "DUMP", table: "knowledge_batches", reason: "Which meeting or document each batch of proposals came from, and what was dropped (reasons only, never the text)." },
  KnowledgeProposal: { decision: "DUMP", table: "knowledge_proposals", reason: "Proposals to client files and who decided them: the review history decision 1 is measured on." },
  AutoApplyPause: { decision: "DUMP", table: "auto_apply_pauses", reason: "Which kinds and clients were sent back to a person after auto-applied items turned out wrong, and who lifted it. Decided by people." },
  AutoCell: { decision: "DUMP", table: "auto_cells", reason: "Which cells of proposals enter a client file on their own, since when, why one went back to a person, and a manager's hold on it. Lost, the nightly rule starts again from the static cells and forgets every hold." },
  AutoCellChange: { decision: "DUMP", table: "auto_cell_changes", reason: "Every move of a cell to automatic and back, by the rule, a kind's pause or a manager: the 14 days of full review count from these." },
  AppSetting: { decision: "DUMP", table: "app_settings", reason: "Settings for all of Ankora changed on a screen (the auto-apply switch and when it was first on). Lost, they fall back to defaults nobody chose." },
  ClientEntity: { decision: "DUMP", table: "client_entities", reason: "The client's legal entities and their registration details. People and systems point at them." },
  ClientFact: { decision: "DUMP", table: "client_facts", reason: "The client file's facts and their history: preferences, scope, decisions, open questions. Typed by people." },
  SystemAccess: { decision: "DUMP", table: "system_access", reason: "The client's system map: accounts, access status and blockers. Typed by people; no secrets (those are in the vault)." },
  ClientDomain: { decision: "DUMP", table: "client_domains", reason: "Which email domains belong to which client. Typed by people, not derivable." },
  ReminderRule: { decision: "DUMP", table: "reminder_rules", reason: "Configuration attached to an important date." },
  ReminderOccurrence: {
    decision: "DUMP",
    table: "reminder_occurrences",
    reason: "Carries the idempotency keys of reminders already sent. Losing it re-sends past reminders to clients on the next run.",
  },
  HolidayCalendarSubscription: { decision: "DUMP", table: "holiday_calendar_subscriptions", reason: "Per-client calendar configuration." },
  Decision: { decision: "DUMP", table: "decisions", reason: "A decision and its context; client-facing and not reconstructible." },
  DecisionOption: { decision: "DUMP", table: "decision_options", reason: "Without the options a decision row means nothing." },
  DecisionResponse: { decision: "DUMP", table: "decision_responses", reason: "What the client actually chose, and when." },
  Notification: { decision: "DUMP", table: "notifications", reason: "In-app state a person sees; read/unread is cheap to keep and jarring to lose." },
  PortalSummary: { decision: "DUMP", table: "portal_summaries", reason: "Client-visible text. Regenerable in principle, but it is what the client last read." },

  // ---- Integrations --------------------------------------------------------
  IntegrationConnection: {
    decision: "DUMP",
    table: "integration_connections",
    // credentialsRef is an opaque pointer into an external secret store
    // (schema comment, spec 17.2) and never the credential itself, so it
    // is safe here and useless to an attacker without that store.
    reason: "Which providers are connected and how they are configured. credentialsRef is a pointer, never a secret.",
  },
  ExternalMapping: { decision: "DUMP", table: "external_mappings", reason: "Local id to external id. Rebuilding it means re-matching every object by hand." },

  // ---- History and evidence ------------------------------------------------
  // These are append-only and regenerate for nothing. They are the
  // answer to "what happened", which is exactly the question asked after
  // the kind of event that makes anyone open a backup at all. They are
  // also the tables that grow without bound, which is what
  // DUMP_SIZE_WARN_BYTES below watches.
  // Credentials vault (6.10.2026). Dumped as stored: ciphertext, IV, tag
  // and a data key wrapped by the production key (VAULT_KEK, a sensitive
  // Vercel variable that is never in a backup). Without that key
  // none of it is readable, so the dump carries no usable secret, and
  // without the rows a restore would silently lose every client login.
  // Restoring keeps the ids, which matters: each ciphertext is bound to
  // its row id and client id (lib/vault/crypto.ts). The nightly XLSX
  // never includes this table (tests/unit/vault-guards.test.ts).
  ClientCredential: {
    decision: "DUMP",
    table: "client_credentials",
    reason: "Clients' logins, encrypted under a key that is not in the backup. Not reconstructible, and unreadable without that key.",
  },
  // Client connections for procedures (ADR 0001 section 24, 4.11.2026).
  // What a screen shows about a connection; the secret itself is a
  // ClientCredential above, encrypted. Without these rows a restore would
  // keep the secrets but lose which procedure uses which account.
  ClientConnection: {
    decision: "DUMP",
    table: "client_connections",
    reason: "Which client accounts the procedures read from and send through, and who approved each. No secret: that is in client_credentials.",
  },
  MailboxAccess: {
    decision: "DUMP",
    table: "mailbox_access",
    reason: "Who besides the admins and the account managers may read or send from each client mailbox through the connector. Without it everyone on a list loses access after a restore.",
  },
  // Passkeys (vault phase 1a). Public keys only; the private half never
  // left anyone's device. Kept so a restore does not force everyone to
  // enrol again before they can open a client's login.
  Passkey: {
    decision: "DUMP",
    table: "passkeys",
    reason: "Which devices may answer \"verify it's you\". Public keys only; without them nobody can reveal a credential until they enrol again.",
  },
  WebAuthnChallenge: {
    decision: "SKIP",
    table: "webauthn_challenges",
    reason: "Single-use challenges that expire in five minutes.",
    recovery: "The next prompt issues a new one.",
  },
  PendingLogin: {
    decision: "SKIP",
    table: "pending_logins",
    reason: "A sign-in halfway between the password and the passkey. Hashed, single use, five minutes.",
    recovery: "The person types their password again.",
  },
  DeviceLinkCode: {
    decision: "SKIP",
    table: "device_link_codes",
    reason: "A six-digit code for adding a device, stored as a hash. Ten minutes, single use.",
    recovery: "The person makes a new code in their profile.",
  },
  McpFileTicket: {
    decision: "SKIP",
    table: "mcp_file_tickets",
    reason: "Fifteen-minute upload and download addresses for Claude, stored as hashes. Expired long before any restore.",
    recovery: "Claude asks for a new address on its next upload or read.",
  },
  StepUpGrant: {
    decision: "SKIP",
    table: "step_up_grants",
    reason: "Five-minute \"verified it's you\" windows. Expired long before any restore.",
    recovery: "The person verifies again on their next reveal.",
  },

  AuditEvent: { decision: "DUMP", table: "audit_events", reason: "The compliance trail. Irreplaceable, and the first thing asked for after an incident." },
  TimeEntryRevision: { decision: "DUMP", table: "time_entry_revisions", reason: "How a billable record changed, which is the defence when a client disputes one." },
  EmailDelivery: { decision: "DUMP", table: "email_deliveries", reason: "Proof that a report or an alert was actually sent." },
  AlertEvent: { decision: "DUMP", table: "alert_events", reason: "Which alerts fired; also what suppresses a duplicate alert after a restore." },
  ReportRun: { decision: "DUMP", table: "report_runs", reason: "Which scheduled report ran, and what it contained." },

  // ---- Marketing site ------------------------------------------------------
  WebsiteLead: {
    decision: "DUMP",
    table: "website_leads",
    // The email to info@ carries the same request, but a mailbox is not a
    // record anyone can count, and attribution exists nowhere else.
    reason: "Every contact request from the site and how the person arrived. The only countable record of where leads come from.",
  },

  // ---- Credentials: deliberately not in the backup -------------------------
  // Every one of these holds a hash or a short-lived grant. Restoring
  // them adds risk to a file that leaves the database boundary and buys
  // nothing, because none of them can be turned back into something a
  // person can use.
  PasswordResetToken: { decision: "SKIP", table: "password_reset_tokens", reason: "Single-use password reset hashes, valid for minutes.", recovery: "The user asks for a new reset link." },
  AgreementSignLink: { decision: "SKIP", table: "agreement_sign_links", reason: "Single-use hashes for signing an agreement without a session or uploading its signed PDF, valid for seven days. An uploaded PDF itself is a client_documents row, which is dumped.", recovery: "An admin sends a new link from the user's page, or the agent issues a new upload link; an uploaded PDF still waiting to be recorded is found in the internal client's documents." },
  PortalLoginToken: { decision: "SKIP", table: "portal_login_tokens", reason: "Single-use portal login hashes, valid for one click.", recovery: "The client asks for a new portal link." },
  McpToolCall: { decision: "SKIP", table: "mcp_tool_calls", reason: "Claude usage measurement (17.11.2026): sizes and timings of MCP tool calls, kept 90 days. Statistics, not records: no business data, and nothing reads them but the usage report.", recovery: "Nothing to regain. Measurement starts again with the next call; the report covers less history until it refills." },
  ClaudePromptCopy: { decision: "SKIP", table: "claude_prompt_copies", reason: "Claude usage measurement (17.11.2026): the kind and length of each prompt copied for Claude, kept 90 days. Statistics, not records.", recovery: "Nothing to regain. Measurement starts again with the next copy." },
  CoworkEvent: { decision: "SKIP", table: "cowork_events", reason: "Claude usage measurement, stage 2 (17.11.2026): Cowork's telemetry events, metadata only, kept 180 days. Statistics, not records.", recovery: "Nothing to regain. Cowork keeps sending; the report covers less history until it refills." },
  ClaudeLimitSample: { decision: "SKIP", table: "claude_limit_samples", reason: "Claude usage measurement, way 3 (17.11.2026): each person's five-hour and weekly limit percentages from the browser extension, kept 90 days. Statistics, not records.", recovery: "Nothing to regain. The extension sends a new reading every 15 minutes." },
  McpAccessToken: { decision: "SKIP", table: "mcp_access_tokens", reason: "Hashed MCP access tokens, one per integration client.", recovery: "Re-issue with scripts/mcp-issue-token.ts." },
  OAuthClient: {
    decision: "SKIP",
    table: "oauth_clients",
    reason: "Holds clientSecretHash. Restoring the row without a usable secret produces a client that fails to authenticate for reasons nobody can see.",
    recovery: "Re-register the client, which mints a fresh secret.",
  },
  OAuthAuthorizationCode: { decision: "SKIP", table: "oauth_authorization_codes", reason: "Authorization grants that expire within a minute of being issued.", recovery: CREDENTIAL_TABLE_RECOVERY },
  OAuthToken: { decision: "SKIP", table: "oauth_tokens", reason: "Hashed OAuth access and refresh tokens; the plaintext exists only on the client.", recovery: CREDENTIAL_TABLE_RECOVERY },
} as const;

/// Columns whose NAME looks like a secret but which are dumped on
/// purpose. The unit test flags any column in a dumped table matching
/// /pass|secret|token|hash|key|credential/i that is neither redacted nor
/// listed here - so the day somebody adds `apiSecret` to a dumped table,
/// the build asks about it instead of the column quietly riding along to
/// Drive.
export const ACKNOWLEDGED_SENSITIVE_COLUMNS: Readonly<Record<string, string>> = {
  "users.tokenVersion": "A revocation counter, not a credential. Restoring it too low would revive revoked sessions.",
  "users.loginPasskeyRequired": "A client's yes/no choice to be asked for a passkey at sign-in. A setting, not a secret, and it must survive a restore.",
  "integration_connections.credentialsRef": "An opaque pointer into an external secret store (schema comment / spec 17.2), never the credential.",
  "holiday_calendar_subscriptions.calendarKey": "A public calendar identifier such as 'IL-jewish'.",
  "important_dates.holidayKey": "A public holiday identifier.",
  "reminder_occurrences.idempotencyKey": "A de-duplication key. Losing it re-sends reminders; it grants nothing.",
  "tasks.importantDateOccurrenceKey": "A de-duplication key for generated tasks.",
  "clients.sourceKeywords": "Words that name the client in a meeting or mail title ('nux'), for finding its material. Not a key of any kind.",
  "system_access.credentialId": "The id of a vault row, a pointer. The secret stays encrypted in client_credentials.",
  "client_connections.credentialId": "The id of a vault row, a pointer. The connection's secret stays encrypted in client_credentials.",
  "auto_apply_pauses.key": "Which kind of proposal (FACT.NOTE) or which client id was paused from auto-apply. A label, not a key of any kind.",
  "auto_cells.key": "Which cell of proposals ('FACT.NOTE|CREATE|HIGH'). A label, not a key of any kind.",
  "auto_cell_changes.key": "Which cell of proposals moved ('FACT.NOTE|CREATE|HIGH'). A label, not a key of any kind.",
  "system_issues.key": "Which failure an issue is about ('tool:create_task', 'comms-recordings:transcribe'). A label, not a key of any kind.",
  "app_settings.key": "A setting's name ('knowledge.auto_apply'). A label, not a key of any kind.",
  "shared_blocks.key": "A library block's name ('כתיבה-בעברית'). A label, not a key of any kind.",
  "agent_lessons.blockKey": "Which block of an agent a lesson is about. A label, not a key of any kind.",
  "agent_client_values.key": "An agent parameter's name ('חתימה'). A label, not a key of any kind; the domain refuses a secret as a value.",
  // Credentials vault. Every one of these is either ciphertext that
  // needs the production key to open, or a flag that says a value exists.
  "client_credentials.secretCiphertext": "AES-256-GCM ciphertext; the data key that opens it is wrapped by a key that is not in the backup.",
  "client_credentials.secretIv": "The GCM nonce. Public by design.",
  "client_credentials.secretTag": "The GCM authentication tag. Public by design.",
  "client_credentials.wrappedDek": "A wrapped data key. Useless without the key-encryption key, which is not in the backup.",
  "client_credentials.kekRef": "Which key wrapped the data key: a 64-bit fingerprint or a KMS key name. An identifier, not a key.",
  "client_credentials.hasPassword": "A yes/no flag for the list screen.",
  "client_credentials.secretUpdatedAt": "When the secret last changed. A timestamp.",
  "passkeys.publicKey": "The public half of a passkey. Verifies a signature; cannot make one.",
  "passkeys.credentialId": "The authenticator's public identifier for the passkey.",
  "employee_agreements.contentHash": "SHA-256 of a published agreement text, so anyone can recompute it. Proves which words were signed; grants nothing.",
} as const;

export const SENSITIVE_COLUMN_PATTERN = /pass|secret|token|hash|key|credential/i;

/// Above this, the serialized dump is still produced and still uploaded,
/// but the nightly job logs a warning naming the largest tables. It is
/// the signal that this JSON-through-the-app design has reached its
/// ceiling and the history tables want a real `pg_dump` on their own
/// schedule instead.
export const DUMP_SIZE_WARN_BYTES = 8 * 1024 * 1024;

/// Above this the dump is still uploaded to Drive but is NOT attached to
/// the nightly email, and the email says so. Resend caps a message at
/// 40MB and a silently rejected email is a worse failure than a smaller
/// one: Drive keeps full fidelity either way.
export const DUMP_EMAIL_ATTACH_MAX_BYTES = 20 * 1024 * 1024;

export function dumpedTables(): string[] {
  return Object.values(BACKUP_COVERAGE)
    .filter((c) => c.decision === "DUMP")
    .map((c) => c.table)
    .sort();
}

export function skippedTables(): string[] {
  return Object.values(BACKUP_COVERAGE)
    .filter((c) => c.decision === "SKIP")
    .map((c) => c.table)
    .sort();
}

export function redactionsByTable(): Record<string, Readonly<Record<string, string | null>>> {
  const out: Record<string, Readonly<Record<string, string | null>>> = {};
  for (const c of Object.values(BACKUP_COVERAGE)) {
    if (c.decision === "DUMP" && c.redact && Object.keys(c.redact).length) out[c.table] = c.redact;
  }
  return out;
}
