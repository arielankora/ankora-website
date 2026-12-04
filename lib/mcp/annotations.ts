// Phase 14 (MCP server writes, docs/adr/0005): the read/write split,
// kept in its own pure module.
//
// These constants could sit in lib/mcp/tools.ts, and did in Phase 13. They
// moved here for one reason: tools.ts imports the domain layer, which
// imports Prisma, so a test cannot load it in the sandbox (see
// tests/unit/reports.test.ts for that limitation). This file has no
// imports at all, so tests/unit/mcp/annotations.test.ts can assert the
// split directly - and the split is worth asserting, because
// `readOnlyHint: true` is what tells a client a tool is safe to call
// without asking the user first. Copying it onto a write tool would be a
// quiet, serious mistake.

/// Tools that only read.
export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/// Tools that write.
///
/// `destructiveHint: false` is accurate and deliberate: almost every write
/// in this surface creates or amends. The exceptions (replace_task_steps,
/// apply_task_plan_steps, delete_time_entry) say so in their own entries.
///
/// `idempotentHint: false` matters most on create_time_entry: calling it
/// twice makes two entries, and a client that assumed otherwise could
/// silently double-book an afternoon on a retry.
export const WRITES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/// Every registered tool and the annotations it carries. The registration
/// in lib/mcp/tools.ts reads from here, so this map and the live server
/// cannot drift apart.
export const TOOL_ANNOTATIONS = {
  list_my_clients: READ_ONLY,
  list_categories: READ_ONLY,
  get_active_timer: READ_ONLY,
  list_my_time_entries: READ_ONLY,
  list_team_members: READ_ONLY,
  list_team_time_entries: READ_ONLY,
  start_timer: WRITES,
  stop_timer: WRITES,
  // Replacing a note with the same text twice leaves the same state, so
  // unlike the other writes this one is genuinely idempotent.
  update_timer_note: { ...WRITES, idempotentHint: true },
  create_time_entry: WRITES,
  // 19.11.2026: correcting one's own finished entry through the same domain
  // functions as the "הזמן שלי" screen. An update that sets the same values
  // twice leaves the same entry (one more revision row, nothing a person
  // sees change), so it is idempotent like update_task.
  update_time_entry: { ...WRITES, idempotentHint: true },
  // Removes an entry from the client's hours (a soft delete, kept in the
  // audit history). Marked destructive so a client asks before calling it.
  // A second call finds nothing to delete and changes nothing.
  delete_time_entry: { ...WRITES, destructiveHint: true, idempotentHint: true },
  // Phase 16 (MCP tasks).
  list_tasks: READ_ONLY,
  list_assignable_people: READ_ONLY,
  create_task: WRITES,
  // A patch that sets the same fields twice leaves the same state - unlike
  // create_task, which makes a second task. Same reasoning as
  // update_timer_note.
  update_task: { ...WRITES, idempotentHint: true },
  // NUX handover pass (lib/mcp/task-extra-tools.ts).
  get_task: READ_ONLY,
  list_decisions: READ_ONLY,
  add_task_steps: WRITES,
  // Ticking a step that is already ticked leaves it ticked.
  set_task_step: { ...WRITES, idempotentHint: true },
  set_task_process: { ...WRITES, idempotentHint: true },
  add_task_comment: WRITES,
  // 29.11.2026: a real message to a colleague, from the user's own number
  // or mailbox. It cannot be taken back, so a client asks before each call.
  share_task: { ...WRITES, destructiveHint: true },
  create_decision: WRITES,
  // P8 (3.11.2026): answers "is this a new vendor?". The answer opens a
  // run; a second call on the same detection is refused, not repeated.
  decide_vendor_check: { ...WRITES, idempotentHint: true },
  // The one tool here that removes something: the open steps of a task,
  // replaced by a new list. Marked destructive so a client asks before
  // calling it. It never removes a step already done or one with time
  // logged against it (removeTaskSteps in lib/app-domain/tasks.ts), and
  // running it twice with the same list leaves the same steps.
  replace_task_steps: { ...WRITES, destructiveHint: true, idempotentHint: true },
  // "קדם עם קלוד" (10.10.2026). Saving a plan adds a version and never
  // overwrites one, and a second identical call is refused by the version
  // check rather than applied twice, so it is a plain write.
  get_task_plan: READ_ONLY,
  save_task_plan: WRITES,
  // The same replacement as replace_task_steps, from the plan's steps, so
  // it carries the same warning: it removes open steps not in the plan.
  apply_task_plan_steps: { ...WRITES, destructiveHint: true, idempotentHint: true },
  // Documents (lib/mcp/document-tools.ts, 12.10.2026). read_document leaves
  // an audit row and a short-lived download address behind, neither of
  // which changes anything a person sees, so it is a read.
  list_documents: READ_ONLY,
  read_document: READ_ONLY,
  // Each call files another document.
  upload_document: WRITES,
  // Issues an address; the filing happens when bytes arrive there. A second
  // call issues a second address and, used, a second document.
  start_document_upload: WRITES,
  // 20.10.2026: changes what a filed document is. Setting the same kind
  // twice leaves it as it was.
  set_document_kind: { ...WRITES, idempotentHint: true },
  // The client file as one document (lib/mcp/client-file-tools.ts,
  // 14.10.2026). Assembled on each call; nothing is written.
  get_client_file: READ_ONLY,
  // The same document, cut (lib/client-file-live.ts, 20.10.2026): a brief,
  // and what changed since a date. Nothing is written.
  get_client_brief: READ_ONLY,
  get_client_changes: READ_ONLY,
  // P8 step 8 (3.11.2026): who is told about a new sub-processor, and how.
  // Reads the clients' answers; nothing is written.
  list_subprocessor_notice_recipients: READ_ONLY,
  // 3.11.2026: writes one client's answer, as the settings form does.
  // Setting the same answer twice leaves it as it was.
  set_client_subprocessor_notice: { ...WRITES, idempotentHint: true },
  // Each call adds a batch of proposals (and may register a source). It
  // writes nothing into the file itself: a person approves on the screen.
  propose_knowledge: WRITES,
  // One address or number in, who it is out (spec 8).
  lookup_contact: READ_ONLY,
  // The guidance, the clients' domains and what was already proposed, for
  // the daily extraction (spec 5.1). Reads only.
  get_extraction_brief: READ_ONLY,
  // 14.11.2026: a new version of the guide, as a draft an admin approves
  // on the screen. Each call adds a version.
  propose_extraction_guide_version: WRITES,
  get_agent: READ_ONLY,
  get_agent_client_context: READ_ONLY,
  get_agent_file: READ_ONLY,
  accept_agent_update: WRITES,
  save_agent_draft: WRITES,
  revert_agent_to_version: WRITES,
  save_agent_client_addition: WRITES,
  record_agent_run: WRITES,
  set_agent_installation_value: WRITES,
  list_my_agents: READ_ONLY,
  propose_agent_change: WRITES,
  install_agent: WRITES,
  // A client's processes, one in full, and the rules that bind them (spec
  // 8). Assembled on each call; nothing is written.
  list_processes: READ_ONLY,
  get_process: READ_ONLY,
  list_policies: READ_ONLY,
  // 1.11.2026: a client's hour bank as of a date, computed on each call.
  // Unlike the screen it closes nothing and refreshes no cache.
  get_hours_bank: READ_ONLY,
  // 17.11.2026: the team's Claude usage, as on /app/claude-usage.
  get_claude_usage: READ_ONLY,
  // 27.11.2026: the failures the system recorded and the nightly runs, as on
  // /app/system-issues; and a note or a fix's link on one (not closing it).
  list_system_issues: READ_ONLY,
  annotate_system_issue: WRITES,
  resolve_system_issue: WRITES,
  // 14.11.2026: a client's WhatsApp conversations and recorded calls.
  list_client_communications: READ_ONLY,
  get_client_communication: READ_ONLY,
  // 26.11.2026: a client's own mailbox through Unipile, read only in this
  // stage. Every read is audited on the connection.
  get_client_mailbox: READ_ONLY,
  search_client_emails: READ_ONLY,
  list_connected_mailboxes: READ_ONLY,
  list_my_mailboxes: READ_ONLY,
  list_sent_emails: READ_ONLY,
  list_email_waits: READ_ONLY,
  list_email_threads_to_extract: READ_ONLY,
  read_email_thread: READ_ONLY,
  read_email_thread_attachment: READ_ONLY,
  mark_email_threads_extracted: WRITES,
  manage_connected_mailbox: WRITES,
  follow_email_reply: WRITES,
  manage_email_wait: WRITES,
  get_client_email: READ_ONLY,
  read_client_email_attachment: READ_ONLY,
  list_client_mail_folders: READ_ONLY,
  // Stage 2 (26.11.2026): writing to the client's mailbox and calendar.
  // A draft is the default and stays in the client's own Drafts. Sending,
  // trashing, deleting a folder, cancelling or deleting an event and
  // deleting a calendar cannot be taken back from here, so they are marked
  // destructive and a client asks the user before each call.
  list_client_email_drafts: READ_ONLY,
  list_client_calendar_events: READ_ONLY,
  save_client_email_draft: WRITES,
  send_client_email: { ...WRITES, destructiveHint: true },
  organize_client_email: { ...WRITES, destructiveHint: true },
  manage_client_mail_folders: { ...WRITES, destructiveHint: true },
  save_client_calendar_event: WRITES,
  respond_client_calendar_event: { ...WRITES, destructiveHint: true },
  manage_client_calendars: { ...WRITES, destructiveHint: true },
  // The procedure as a document (23.10.2026): the Hebrew to translate, and
  // the English saved as a draft a manager approves on the screen. Saving
  // again replaces the draft, so a retry does no harm.
  get_procedure_for_translation: READ_ONLY,
  save_procedure_translation: { ...WRITES, idempotentHint: true },
  // 14.11.2026 (stage 3): a draft of steps for a process with none yet.
  // A second call is refused once the process has steps.
  save_procedure_draft: WRITES,
  set_process_rhythm: WRITES,
  create_process: WRITES,
  update_process: WRITES,
  resolve_process_lesson: WRITES,
  mark_process_reviewed: WRITES,
  set_contact_ended: WRITES,
  update_date: { ...WRITES, idempotentHint: true },
  set_client_audit_requirements: { ...WRITES, idempotentHint: true },
  // New-client wizard (26.11.2026). Opening a setup twice makes two
  // clients; filling one adds items, and adding the same domain or
  // contact again is refused, so neither is idempotent.
  start_client_onboarding: WRITES,
  get_client_onboarding: READ_ONLY,
  update_client_onboarding: WRITES,
  confirm_procedure_still_right: { ...WRITES, idempotentHint: true },
  // 14.11.2026 (stage 4, "להכין לביקורת"): a draft with how each step is
  // known to be done, and scope and controls where the process has none.
  save_procedure_audit_draft: WRITES,
  // The answer about a run's procedure (spec 5.4). One per run: a second
  // call is refused, not applied twice.
  record_run_lesson: WRITES,
  // 31.10.2026: the stranger test. Each call records another test, or
  // writes an answer into the client's file.
  record_stranger_test: WRITES,
  answer_stranger_question: WRITES,
  // Opens a run of a process (spec 8): a task with the procedure's steps.
  // Each call opens another run, so it is not idempotent.
  start_process: WRITES,
  // The ongoing processes the user owns or backs up, and when each check
  // is due (spec 3.8). Reads only.
  list_my_routines: READ_ONLY,
  // A check of an ongoing process. An issue also opens a task, so a second
  // call is a second check and possibly a second task.
  record_process_check: WRITES,
  // Employee lifecycle (lib/mcp/employee-tools.ts, 15.10.2026). The status
  // is a read. Recording a returned PDF is a write, and idempotent: a
  // second call for the same person, kind and version returns the first.
  get_employee_status: READ_ONLY,
  // Issues a 15-minute download address for a blank form. It writes a
  // ticket row and nothing a person sees, like read_document's address.
  get_blank_agreement_pdf: READ_ONLY,
  // A new upload code each call, replacing the last unused one.
  issue_agreement_upload_code: WRITES,
  // Marks one upload reviewed; a second call is refused, not applied twice.
  dismiss_pdf_upload: WRITES,
  record_pdf_signature: { ...WRITES, idempotentHint: true },
  // "אישורים" from Claude (lib/mcp/approval-tools.ts, 2.11.2026). The list
  // reads. A decision is taken only on a row still waiting, so a second
  // identical call is refused rather than applied twice. Each is a plain
  // write, and the tool descriptions have the user asked before it.
  list_approvals: READ_ONLY,
  decide_approval: WRITES,
  decide_knowledge_proposals: WRITES,
  // Managers only: how proposals ended, metadata only (3.11.2026).
  get_proposal_stats: READ_ONLY,
  // The blog (lib/mcp/blog-tools.ts, 28.11.2026), listed only for people on
  // BLOG_WRITERS. Reads change nothing. Every write commits to the site's
  // repository, so none is claimed idempotent, even the saves that would
  // leave the same file twice (an idempotencyKey replays instead).
  // Publishing and unpublishing change what the public sees, so they are
  // marked destructive and a client asks the person before each call.
  blog_list_posts: READ_ONLY,
  blog_get_post: READ_ONLY,
  blog_check_post: READ_ONLY,
  blog_status: READ_ONLY,
  blog_start_image_upload: WRITES,
  blog_upload_image: WRITES,
  blog_save_post: WRITES,
  blog_save_post_pair: WRITES,
  blog_publish: { ...WRITES, destructiveHint: true },
  blog_unpublish: { ...WRITES, destructiveHint: true },
} as const;

export type ToolName = keyof typeof TOOL_ANNOTATIONS;

/// Tools that read data belonging to someone other than the caller. Each
/// must assert `time_entry.edit_others` - the same permission the admin
/// screen and the CSV export route already gate this data on.
export const TEAM_TOOLS = ["list_team_members", "list_team_time_entries", "get_employee_status", "get_blank_agreement_pdf"] as const;
/// record_pdf_signature asserts the same permission but is a write, so it
/// is listed in WRITE_TOOLS rather than here (team tools are reads).

/// Tools that write.
export const WRITE_TOOLS = [
  "start_timer",
  "stop_timer",
  "update_timer_note",
  "create_time_entry",
  "update_time_entry",
  "delete_time_entry",
  "create_task",
  "update_task",
  "add_task_steps",
  "set_task_step",
  "set_task_process",
  "add_task_comment",
  "share_task",
  "create_decision",
  "replace_task_steps",
  "save_task_plan",
  "apply_task_plan_steps",
  "upload_document",
  "start_document_upload",
  "set_document_kind",
  "propose_knowledge",
  "propose_extraction_guide_version",
  "accept_agent_update",
  "save_agent_draft",
  "revert_agent_to_version",
  "save_agent_client_addition",
  "record_agent_run",
  "annotate_system_issue",
  "resolve_system_issue",
  "set_agent_installation_value",
  "propose_agent_change",
  "install_agent",
  "set_client_subprocessor_notice",
  "start_process",
  "record_process_check",
  "save_procedure_translation",
  "save_procedure_draft",
  "set_process_rhythm",
  "create_process",
  "update_process",
  "resolve_process_lesson",
  "mark_process_reviewed",
  "set_contact_ended",
  "update_date",
  "set_client_audit_requirements",
  "start_client_onboarding",
  "update_client_onboarding",
  "confirm_procedure_still_right",
  "save_procedure_audit_draft",
  "record_run_lesson",
  "record_stranger_test",
  "answer_stranger_question",
  "record_pdf_signature",
  "issue_agreement_upload_code",
  "dismiss_pdf_upload",
  "decide_approval",
  "decide_knowledge_proposals",
  "decide_vendor_check",
  "save_client_email_draft",
  "send_client_email",
  "organize_client_email",
  "manage_client_mail_folders",
  "save_client_calendar_event",
  "respond_client_calendar_event",
  "manage_client_calendars",
  "manage_connected_mailbox",
  "follow_email_reply",
  "manage_email_wait",
  "mark_email_threads_extracted",
  "blog_start_image_upload",
  "blog_upload_image",
  "blog_save_post",
  "blog_save_post_pair",
  "blog_publish",
  "blog_unpublish",
] as const;

/// Phase 16: task tools are NOT in TEAM_TOOLS.
///
/// Reading a colleague's hours needs `time_entry.edit_others`; seeing and
/// assigning a task on a client you share does not - see assignableUsers()
/// in lib/app-domain/tasks.ts for why the two questions get different
/// gates. list_tasks does surface an assignee's name, but only for tasks
/// on clients the caller already works on, which is the same scope the
/// Tasks screen has always had.

// The client portal connector (lib/mcp/portal-tools.ts, /api/mcp/portal).
// A separate table because it is a separate server: a client's Claude
// sees these and nothing from TOOL_ANNOTATIONS. One write, the portal's
// own: answering a decision. It is final, so it is not idempotent - a
// second call is refused by the domain, never applied twice.
export const PORTAL_TOOL_ANNOTATIONS = {
  get_status: READ_ONLY,
  list_tasks: READ_ONLY,
  list_decisions: READ_ONLY,
  answer_decision: WRITES,
  weekly_report: READ_ONLY,
  monthly_report: READ_ONLY,
  hour_bank: READ_ONLY,
} as const;

export const PORTAL_WRITE_TOOLS = ["answer_decision"] as const;
