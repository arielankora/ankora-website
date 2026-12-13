// Shared setup for integration tests that hit a real Postgres database.
//
// These tests need the generated Prisma Client (`npx prisma generate`)
// and a reachable DATABASE_URL - point it at a throwaway local/dev
// database, never at Production. A convenient local option:
//
//   npm run db:dev            # starts the embedded dev Postgres
//   npx prisma migrate deploy # applies prisma/migrations/*
//   DATABASE_URL="postgresql://ankora:ankora_dev_only@127.0.0.1:55432/ankora_dev" npm run test
//
// This file only truncates tables between tests - it never creates the
// schema itself, so migrations must already be applied before running.
import { afterAll, beforeEach } from "vitest";
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();

const TABLES = [
  "audit_events",
  // Claude usage measurement (17.11.2026): before the users they point at.
  "mcp_tool_calls",
  "claude_prompt_copies",
  "cowork_events",
  "claude_limit_samples",
  // Marketing site contact requests (11.10.2026). No foreign keys.
  "website_leads",
  // Communications storage, stage 2 (1.11.2026): transcripts before the
  // recordings they belong to. No foreign keys to anything else.
  "transcripts",
  "call_recordings",
  "call_recording_skips",
  "drive_file_deletions",
  // System issues and the cron run log (27.11.2026). No foreign keys.
  "system_issues",
  "cron_runs",
  // Stage 3: messages before conversations before channels.
  "comms_attachments",
  "comms_messages",
  "comms_conversations",
  "comms_blocks",
  // "התיבות שלי" (27.11.2026): threads and blocks before their mailboxes.
  "task_mail_waits",
  "mail_threads",
  "mail_blocks",
  "mail_channels",
  "comms_channels",
  "comms_line_owners",
  // Phase 4 tables truncate before the Phase 3 tables they (loosely)
  // reference - email_deliveries -> alert_events -> alert_rules -> clients.
  // alert_events.hourBankId is a plain column (no FK - see ADR 11.3), so
  // it does not need to precede hour_banks below.
  "email_deliveries",
  // Phase 6 tables - report_runs (child) before report_schedules
  // (parent); email_deliveries above already references report_runs via
  // reportRunId (nullable, onDelete: SetNull) so it's truncated first.
  "report_runs",
  "report_schedules",
  "alert_events",
  "alert_rules",
  // Phase 3 tables truncate before the Phase 1/2 tables they reference.
  "hour_bank_adjustments",
  "hour_banks",
  "billing_policies",
  // Phase 10 tables ("מועדים חשובים") truncate before "tasks" (which now
  // carries a nullable importantDateId FK) and before the Phase 1 tables
  // (clients/users/categories) every one of these ultimately references.
  // CASCADE makes the exact order mostly academic, but kept logical for
  // readability, matching every other block's own comment above.
  // Org brain, phase 2 (13.10.2026). The two link tables reference
  // clients; persons and organizations reference nothing and would
  // otherwise survive every reset.
  "client_contacts",
  "client_organizations",
  "extraction_guides",
  "agent_lessons",
  "agent_runs",
  "shared_block_versions",
  "shared_blocks",
  "agent_client_additions",
  "agent_client_values",
  "agent_installations",
  "agent_versions",
  "agents",
  // Agent categories (24.11.2026). No foreign keys.
  "agent_categories",
  // Auto-apply (3.11.2026): its pauses and the switch. No foreign keys;
  // left alone, a pause from one test would hold the next.
  "auto_apply_pauses",
  // Stage 5 of extraction quality (13.12.2026). No foreign keys.
  "auto_cells",
  "auto_cell_changes",
  "app_settings",
  "request_types",
  "process_stranger_questions",
  "process_stranger_tests",
  "process_checks",
  "process_lessons",
  "process_versions",
  "processes",
  "policy_exceptions",
  "client_policies",
  "client_narratives",
  "knowledge_proposals",
  "knowledge_batches",
  "client_facts",
  "client_entities",
  "system_access",
  "client_sources",
  "client_domains",
  "persons",
  "organizations",
  "reminder_occurrences",
  "reminder_rules",
  "important_dates",
  "holiday_calendar_subscriptions",
  // Phase 2 tables truncate before the Phase 1 tables they reference.
  // Credentials vault (6.10.2026). Before clients and users, both of
  // which it references.
  "step_up_grants",
  "pending_logins",
  "webauthn_challenges",
  "passkeys",
  "client_credentials",
  "time_entry_revisions",
  "time_entries",
  // Portal notes (4.11.2026): before the tasks they belong to.
  "task_portal_notes",
  // P8 vendor detections (3.11.2026): before the tasks they point at.
  "vendor_detections",
  "tasks",
  "user_client_access",
  "client_users",
  "categories",
  "clients",
  "password_reset_tokens",
  "users",
];

export async function resetDb() {
  await prisma.$transaction(TABLES.map((t) => prisma.$executeRawUnsafe(`TRUNCATE TABLE "${t}" CASCADE;`)));
}

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});
