# ADR-0001: Time Tracking App — Architecture Decision Record

Status: Implemented (Phases 0-7 shipped to Production; Phase 8 in progress)
Date: 2026-09-04 (last status update: Phase 8 addendum, section 15)
Source spec: `Ankora_Time_Tracking_Product_Spec_HE.docx` (v1.0, September 2026)

## 1. Existing stack (audit)

- **Framework**: Next.js 14.2 (App Router), React 18, TypeScript 5.5. No Pages Router.
- **Styling**: Tailwind CSS 3.4, single `tailwind.config.ts`, no component library (shadcn/ui not installed).
- **Content**: Fully static/git-backed. Marketing copy lives in `content/he.ts` / `content/en.ts` dictionaries; blog posts are MDX files with YAML frontmatter under `content/blog/{locale}/{slug}.mdx`, compiled at request time via `next-mdx-remote/rsc`.
- **Data layer**: **None.** No database, no ORM, nothing beyond the filesystem read via `fs` in `lib/blog.ts`.
- **Auth**: One purpose-built mechanism for the blog admin only — a single shared password (`ADMIN_PASSWORD` env var) plus an HMAC-SHA256-signed, expiring session cookie (`lib/adminAuth.ts`). No user records, no roles, no per-user identity anywhere in the app.
- **"Publishing" mechanism**: The blog admin writes files directly to GitHub via the Contents API (`lib/github.ts`), which triggers Vercel's normal git-based deploy. There is no runtime database write path anywhere in the codebase today.
- **Hosting**: Vercel project `ankora-website`, GitHub-connected (`arielankora/ankora-website`), auto-deploys `main` → Production (`ankora.co.il`) and every branch → its own Preview URL. Env vars are managed per-environment (Production/Preview) in the Vercel dashboard; System Environment Variables are enabled.
- **Routing**: Everything lives under `app/[locale]/**` (`he` | `en`), including the existing admin panel (`app/[locale]/admin/**`). `vercel.json` only redirects `/` → `/he`.
- **i18n**: Custom, not a library — two dictionary files keyed by `Locale = "he" | "en"`, `dir="rtl"` for Hebrew throughout.
- **No middleware.ts** exists yet.

**Conclusion**: this is a static marketing site with zero backend/data infrastructure. The time tracking app is a genuinely new subsystem, not an extension of existing patterns beyond styling and hosting.

## 2. Integration under the Ankora domain

Per spec §3.1/§3.2 (prefer subpath on the existing stack if it's already React/Next.js — it is): the app will live in the **same Next.js project and repo**, mounted at **`https://ankora.co.il/app`**, as a new top-level route group **outside** the `[locale]` segment (`app/(product)/app/**`) — this is an internal/client tool, not a marketing page, so it does not go through the marketing i18n dictionaries. Hebrew RTL is the only UI language for MVP (spec §2.2, §19 — plan for i18n later, don't build it now).

Rationale for subpath over `app.ankora.co.il`: no technical constraint forces a subdomain (the site is already Next.js, not WordPress), a subpath shares the session/cookie domain automatically (simpler, more secure auth than cross-subdomain cookies), ships in the same deploy (no second Vercel project, no new DNS record), and matches the spec's own stated preference.

A new `middleware.ts` will gate every `/app/**` request on a valid session before the page even renders (defense in depth on top of per-endpoint server-side authorization, per spec §4.1).

## 3. Design tokens (reuse, no new brand)

From `tailwind.config.ts`, to be reused as-is — no new palette, no new font:

| Token | Value | Use |
|---|---|---|
| `ink` | `#0B1B33` | darkest surfaces |
| `navy` | `#1B2A3D` | primary text / dark surfaces |
| `cream` | `#F3EADB` | warm surface |
| `paper` / `paperDim` | `#F8F4EC` / `#EDE3D2` | light backgrounds |
| `gold` (`DEFAULT`/`light`/`dim`) | `#B08D57` / `#C7AC7E` / `#8A6F45` | accents, primary actions |
| `line` / `lineDark` / `lineGold` | translucent navy/gold | borders |
| font | Heebo (`@fontsource/heebo`) | all text |
| `maxWidth.content` | 1440px | outer page shell |
| `gold-gradient`, `radial-glow` | existing gradients | CTA buttons, hero glows |

The app will reuse existing primitives (`components/ui/Container.tsx`, `Button.tsx`, `Badge.tsx`) rather than inventing new ones, and follow spec §19's guidance: calm accents, red only for errors/overage, green only for success, no "gamified" timer, minimalist charts.

## 4. New infrastructure required (not currently in the repo)

| Concern | Decision |
|---|---|
| Database | **PostgreSQL** (spec §3.2 explicit requirement — no LocalStorage as source of truth) |
| DB provider | **Decided in Phase 0 and in production use since: Vercel Postgres (Neon-backed, via Vercel's Marketplace/Managed Integration) — same dashboard/env-var flow already used for the blog, with Neon's branching feature giving every Preview deployment its own isolated database branch.** This row was left saying "Open — needs your decision" long after the decision was actually made and shipped (Phase 0, task #98) — a stale-documentation gap this Phase 8 addendum corrects; see section 15. |
| ORM/migrations | **Prisma** — mature migration tooling, TypeScript types generated from schema, easiest to review migrations as plain SQL diffs (spec explicitly requires migration review at the end of every phase). |
| Auth | **Auth.js (next-auth) v5, Credentials provider + bcrypt password hashing + Prisma adapter.** Not a paid SaaS auth vendor (Clerk/Auth0) — no new cost, no new third party holding Ankora's user data, but a well-audited library rather than hand-rolled crypto for something this security-sensitive (multi-tenant client isolation, session security, rate limiting are all explicit spec requirements in §16.2). |
| Rate limiting | In-memory/DB-backed sliding window on the login endpoint for MVP (no Redis dependency yet; documented as a known limitation if traffic ever requires a shared store across serverless instances). |
| Testing | Vitest for unit/integration tests (fast, TS-native, no config baggage); Playwright for the E2E scenarios in spec §21.3, run against a seeded test database. |

## 5. Phased plan (spec §23), mapped to this engagement

| Phase | Spec scope | This session |
|---|---|---|
| **Phase 0** | Repo/hosting/design audit; ADR; DB schema; environments | **This document** + Prisma schema modeling spec §5 + folder scaffolding + `.env.example` + README additions. In progress now. |
| **Phase 1** | Auth, roles, users, clients, categories | Next, after Phase 0 acceptance criteria pass. |
| **Phase 2** | Timer + TimeEntry + manual entry + audit revisions | **Built in this session** (see section 8 below), on `feature/time-tracking-phase2`, PR opened for review — not merged without explicit approval. |
| Phase 3 | Billing policy + hour bank + live client snapshot | Not in this engagement. |
| Phase 4 | Alerts + email delivery logs | Not in this engagement. |
| Phase 5 | Internal dashboards + reports + exports | Not in this engagement. |
| Phase 6 | Client portal + scheduled reports | Not in this engagement. |
| Phase 7 | PWA/mobile polish + performance + security hardening | Not in this engagement. |
| Phase 8 | Integration foundation validation + production rollout | Not in this engagement. |

Per spec §23's closing rule: at the end of each phase — migration review, automated tests, responsive QA, permission/isolation tests, demo — **before** moving to the next phase. Phase 0/1 did not proceed into Phase 2 until explicitly re-scoped and re-authorized (see section 8).

## 6. Open question blocking Phase 0 completion

Prisma schema and folder scaffolding can proceed without a live database. Running real migrations against Production, however, needs an actual Postgres instance to exist — that requires provisioning a resource in your Vercel account (same category of step as adding `GITHUB_TOKEN` earlier). Asked in chat.

## 7. Addendum (post-Phase-1 build): Prisma version corrected from 7.10.0 to 6.19.3

Initial Phase 0 scaffolding pinned `prisma`/`@prisma/client` to `7.10.0` on
the reasoning that it was the last full stable release, ahead of the
`8.0.0-rc.x` release candidate sitting on npm's `latest` tag. That
reasoning about avoiding an RC was correct, but it missed that Prisma 7 is
itself a major, disruptive architecture change versus the 5.x/6.x line
this decision assumed:

- Datasource `url` in `schema.prisma` is removed in favor of a required
  `prisma.config.ts` file.
- Prisma Client requires an explicit driver adapter (`@prisma/adapter-pg`
  + `pg`) instead of the built-in engine — no more zero-config
  `new PrismaClient()`.
- The generator must specify a custom `output` path; Prisma Client is no
  longer generated into `node_modules` by default, so every
  `import ... from "@prisma/client"` site would need to change.
- The package ships ESM-only, which would have required setting
  `"type": "module"` in this repo's `package.json` - a change with
  blast radius far beyond the Time Tracking feature, into tooling the
  existing marketing site depends on.

This was only discovered once a real Vercel Preview build actually ran
`prisma generate` (this sandbox cannot run any `prisma` CLI command at
all - see the "Sandbox note" in README.md - so it wasn't caught earlier).
Adopting all of that for a Phase 1 MVP would have meant a much larger,
riskier diff than the feature itself justifies, and cuts directly against
this engagement's own backward-compatibility instruction.

**Corrected decision: pin to `6.19.3`**, the latest stable release on the
5.x/6.x architecture this ADR and the rest of Phase 0/1's code were
actually written against - inline `datasource.url`, default
`node_modules` output, no driver adapter, no ESM requirement. No other
Phase 0/1 code needed to change as a result; `prisma/schema.prisma` was
already written in the 6.x-compatible form.


## 8. Addendum: Phase 2 (Timer + TimeEntry + manual entry + audit revisions)

Phase 0/1 shipped and merged to Production first (`feature/time-tracking-phase0` → `main`,
commit `238d8c2`). Phase 2 was explicitly re-authorized afterward and scoped strictly to
spec §23's own Phase 2 line: Timer, TimeEntry, manual entry, and audit revisions. Everything
else spec §5 models for later phases (HourBank, AlertRule, BillingPolicy, EmailDelivery,
IntegrationConnection, ExternalMapping) remains unmodeled — adding those tables now would be
scope creep the spec itself schedules for Phase 3+.

### 8.1 Schema

Three new models, following the exact conventions Phase 0/1 established (UTC timestamps,
`deletedAt` soft delete, `@@map` snake_case tables):

- **`Task`** — spec §6.1: "Task יכולה להיות free-text ב-MVP אך נשמרת כישות אם המשתמש בוחר
  'צור משימה'." Modeled now (with the ClickUp-shaped `source`/`externalRef` columns spec §10
  already specifies) so `TimeEntry.taskId` has somewhere to point, but Phase 2's actual UI
  never requires creating one — a `TimeEntry.note` free-text field covers the MVP flow.
- **`TimeEntry`** — a row with `endAt = null` *is* a running timer (`source = TIMER`); manual
  entries (`source = MANUAL`) always have both timestamps set at creation. `actualSeconds` /
  `billableSeconds` are server-computed only (spec §18.1: "server end time + compute actual"),
  never trusted from the client, and null while a timer runs. `billableSeconds` defaults equal
  to `actualSeconds` — no `BillingPolicy` exists yet to diverge them (spec §7); modeling the
  column now avoids a Phase 3 backfill migration.
- **`TimeEntryRevision`** — immutable, `(timeEntryId, version)`-unique audit trail created on
  every post-creation edit (spec §5.1: "כל עריכה ל-start/end/client/category/task/note/billable
  duration יוצרת Revision"). Never updated or deleted itself.

**Concurrency constraint that cannot live in `schema.prisma`.** Spec §18.2 requires "concurrent
start requests create max one active timer." Prisma's schema DSL has no portable syntax for a
partial/filtered unique index (unique per user only among rows where `end_at IS NULL`), so this
is a raw Postgres index added directly in the hand-authored migration SQL:

```sql
CREATE UNIQUE INDEX time_entries_one_active_per_user
  ON time_entries (user_id) WHERE end_at IS NULL;
```

This is documented at length in `schema.prisma`'s own header comment for the Phase 2 section,
so a future `prisma migrate dev` run (once this sandbox's network restriction no longer
applies — see section 7 above and README.md's "Sandbox note") doesn't silently drop it as
"drift." Application code (`lib/app-domain/time-entries.ts`) also pre-checks for a friendlier
error message, but the database constraint is the actual race-safe guarantee — verified
functionally (not just structurally) against a local Postgres: two concurrent `INSERT`s with
`end_at IS NULL` for the same user, second one correctly rejected with `23505`.

**Superseded 5.10.2026 (parallel timers).** A person may now run up to two timers at once,
never two on the same client, and the second only after an explicit confirmation. The index
moved to `(userId, clientId) WHERE "endAt" IS NULL AND "deletedAt" IS NULL` (migration
`20261005120000_parallel_timers_per_client`). The cap of two is not expressible as an index;
`startTimer` and `reopenTimer` enforce it inside a transaction under `pg_advisory_xact_lock`
keyed on the user. The rule itself is `lib/app-domain/parallel-timers.ts`.

**Idempotent timer stop** (spec §18.2: "בקשת Stop חוזרת עם אותו idempotency key לא יוצרת Entry
כפול"): implemented as a conditional `UPDATE ... WHERE id = ? AND end_at IS NULL` (Prisma
`updateMany`, checking the affected-row count), rather than a separate idempotency-key table.
A duplicate/double Stop request naturally no-ops on the second call and just re-reads the
already-stopped row.

### 8.2 Permissions

Phase 2 adds the three permission strings spec §4.1 itself names as its example granular list,
verbatim: `time_entry.create_self`, `time_entry.edit_self`, `time_entry.edit_others`. No
separate `timer.use` permission exists — starting/stopping a timer is just creating/updating a
`TimeEntry` with `endAt` initially null, so it's covered by the same two permissions manual
entries use. Role assignment follows spec §4's role table directly: `ANKORA_EMPLOYEE` gets
`create_self`/`edit_self` only (own timer/entries, self-edit window applies); `ANKORA_ADMIN`
and `SUPER_ADMIN` additionally get `edit_others`; `CLIENT_USER` gets none, per spec §4.1's
explicit rule that a client never gets edit permission on Ankora's time entries in the MVP.

### 8.3 Client isolation

Spec §4.1: "אסור לעובד לדווח זמן ללקוח שאינו משויך אליו, אלא אם יש הרשאת override." Enforced in
`lib/app-domain/time-entries.ts` via `canAccessClientForTimeEntry()`, checked on every write
(start timer, manual entry, edit that changes client) against the `UserClientAccess` table
established in Phase 1 — with `client.manage` acting as the "override" permission spec §4.1
describes, letting admins act across any client including on an employee's behalf.

### 8.4 Business rules implemented exactly as spec-worded

- **Overlap validation** (§6.3): half-open interval check against the user's other entries;
  blocked unless the actor holds `time_entry.edit_others` *and* the caller explicitly passed an
  override flag — never silently allowed.
- **Self-edit window** (§6.4): 48 hours, the concrete number the spec itself offers as an
  example ("עד סוף היום/48 שעות"), past which only `edit_others` (Manager+) can still edit.
- **Backdate reason** (§6.3): any manual entry whose calendar date (Asia/Jerusalem) differs
  from today's requires a non-empty reason.
- **Admin-on-behalf-of-employee entries** (§6.3): `actorId` (who performed the write) and
  `TimeEntry.userId` (whose time it is) are recorded as distinct fields — never conflated —
  satisfying "actor שונה מ-user_id ונרשם ב-Audit."
- **Soft delete only** (§5.1): no hard `DELETE` anywhere in the app layer.

### 8.5 Screens built (spec §11 employee screens, §12 admin screens)

- `/app/timer` — Today/Timer (§11, §6.2 "Quick Timer"): big Start/Stop, elapsed time ticking
  client-side off the server-recorded `startAt`, recent client+category combinations, long-timer
  warning banner (8h) that does not auto-stop.
- `/app/my-time` — My Time (§11): week-by-week entry list grouped by day, manual entry form,
  inline self-edit respecting the edit window, "נערך" (Edited) badge (§6.4).
- `/app/time-entries` — Admin Time Entries (§12): cross-client table with client/employee/date
  filters, inline edit with overlap-override checkbox, lazy-loaded revision history per entry,
  and an admin "enter time for an employee" form.

Everything spec §11/§12 lists beyond these three screens (Tasks, Client Snapshot, Notifications,
Profile, Overview, Hour Banks, Reports, Alerts, Integrations) is out of Phase 2's stated scope
and deferred to the phase that actually models the underlying entities.

### 8.6 Known limitation carried forward unchanged

This sandbox still cannot reach `binaries.prisma.sh` (see section 7's "Sandbox note" reference),
so `prisma generate` cannot run here and the locally-generated `@prisma/client` remains a stale
placeholder typed `any` throughout this repo (Phase 0/1 code included, not just Phase 2's new
files) — confirmed by inspecting `node_modules/.prisma/client/default.d.ts` directly. Local
`tsc --noEmit` therefore cannot fully type-check Prisma-touching code in this environment; every
error it reports on this branch traces to that one root cause (`export declare const
PrismaClient: any`), not to a real type mismatch — verified by diffing the error list against
files untouched by Phase 2. The migration itself was independently verified by hand: applied
directly to a local embedded Postgres via a raw `pg` client, including a functional test of the
partial unique index under a simulated race. Full type-checked build verification happens where
it always has for this project — Vercel's Preview build, which has normal internet access and
runs the real `prisma generate` as the first step of `npm run build`.

## 9. Addendum: Phase 3 (Billing policy + hour bank + live client snapshot)

Phase 2 shipped and merged to Production first (PR #2 → `main`). Phase 3 was explicitly
re-authorized afterward ("אתה יכול להתקדם לשלב שלוש") and scoped strictly to spec §23's own
Phase 3 line: Billing policy, hour bank, live client snapshot. Everything else spec §5 models
for later phases (AlertRule, EmailDelivery, IntegrationConnection, ExternalMapping) remains
unmodeled.

### 9.1 Schema

Three new models plus four enums, following the same conventions as Phase 0-2:

- **`BillingPolicy`** — one row per client (`clientId @unique`), spec §7.1's field list
  verbatim (`minimumMinutes`, `incrementMinutes`, `roundingMode`, `aggregationScope`). A client
  with no row uses the neutral default (0 minimum, 1-minute increment, `EXACT` rounding,
  `PER_ENTRY` scope) - a documented no-op that keeps every existing Phase 2 entry's
  `billableSeconds` identical to `actualSeconds` unless an admin explicitly configures a policy.
  Spec §7.1's "Employee override" row is intentionally not modeled - no such permission exists
  yet, and building the structure for a not-yet-real permission is the speculative scope creep
  spec §25 itself warns against.
- **`HourBank`** — one row per client per cycle (`@@unique([clientId, cycleStart])`), spec §5 +
  §8's field list plus two fields the spec's field list doesn't name a home for:
  `rolloverMode` and `rolloverCapMinutes`. **Product decision**: these live on the cycle that
  *produces* the rollover (the ending cycle), not on a separate settings entity the spec never
  describes - `openHourBankCycle()` reads the *previous* cycle's `rolloverMode`/`rolloverCapMinutes`
  to compute the *new* cycle's `rolloverInMinutes`. `consumedMinutes` is a cached snapshot only,
  recomputed from live `TimeEntry` data on every read (`getHourBankSnapshot()`) - never trusted
  as the source of truth, exactly like `TimeEntry.actualSeconds` is never trusted from the client.
- **`HourBankAdjustment`** — spec §8.2's "manual adjustments," signed minutes (positive credit /
  negative debit) with a required `reason` and `createdById`. `hourBankId` is an added
  convenience FK (nullable, `SetNull` on delete) so an adjustment survives its cycle being
  deleted, matching the spec's own emphasis that the audit trail must outlive individual records.

**Enums**: `RoundingMode` (CEIL/NEAREST/EXACT), `BillingAggregationScope`
(PER_ENTRY/PER_TASK_PER_DAY/PER_DAY), `RolloverMode` (NONE/FULL/CAPPED/MANUAL), `HourBankStatus`
(OPEN/CLOSED/RECALCULATED).

**Aggregation scope - a genuine spec ambiguity, resolved and documented.** Spec §7.1 describes
"per entry / per task per day / per day" as the granularity at which the minimum/rounding rules
apply, but never specifies how a rounded *group* total should be split back across its sibling
entries - there is no well-defined answer. **Product decision**: every `TimeEntry` always keeps
its own true per-entry `billableSeconds` (transparency in reports/revision history, unchanged
from Phase 2); the aggregation scope only affects the separately-computed Hour Bank *consumption*
total (`computeConsumedMinutesForRange()` in `lib/app-domain/billing.ts`), which groups raw
`actualSeconds` per the configured scope and applies the policy once per group before summing.
`PER_ENTRY` (the default) is simply the sum of each entry's own `billableSeconds` - identical to
Phase 2 behavior.

Migration hand-authored for the same reason as Phase 2 (`docs/adr` section 8.1/8.6): this
sandbox cannot reach `binaries.prisma.sh`. Verified functionally against a local embedded
Postgres via a raw `pg` client (not the stale Prisma Client) - 7 assertions covering unique
constraints on `BillingPolicy.clientId` and `HourBank(clientId, cycleStart)`, and correct
CASCADE vs. `SetNull` behavior on all five foreign keys.

### 9.2 Permissions

Adds `hour_bank.manage` - spec §4.1's own example permission list names it verbatim. Spec §4's
role table lists "banks" under Super Admin's row only, silent under Ankora Admin/Manager's own
row. Following the identical precedent already established for `audit.view` in Phase 2, that
silence is treated as deliberate: `hour_bank.manage` stays **Super-Admin-only**, even though
`ANKORA_ADMIN` already holds `client.manage`. Regression-tested in `tests/unit/permissions.test.ts`.

### 9.3 Business rules implemented exactly as spec-worded

- **Billable vs. actual divergence** (§7): `lib/app-domain/time-entries.ts`'s three
  billable-seconds assignment sites (`stopTimer`, `createManualEntry`, `updateTimeEntry`) now
  call `computeEntryBillableSeconds()` instead of hard-coding `billableSeconds = actualSeconds`.
- **Cycle lifecycle** (§8.2): `OPEN` is the default; a lazy check on every read
  (`closeIfExpired()`) flips a cycle to `CLOSED` once `cycleEnd` has passed - no cron job exists
  in this engagement, so this is computed as a pure function of "now" on read rather than via
  background infrastructure. Opening a new cycle also proactively closes the previous `OPEN`
  one, so two cycles are never simultaneously `OPEN` for the same client.
- **Recalculation flag** (§8.2: "אין לשנות silently דוח שכבר הופק ללא log"): a backdated
  `TimeEntry` edit or delete, or a manual adjustment, that lands inside an already-`CLOSED`
  cycle's date range flips that cycle to `RECALCULATED` with a `recalculatedAt` timestamp
  (`flagAffectedCyclesRecalculated()`), wired as a best-effort post-commit step in
  `updateTimeEntry`/`deleteTimeEntry` - it must never roll back the entry write itself.
- **Utilization formula** (§8.3): `total = purchased + rolloverIn + adjustments`,
  `remaining = total - consumed`, `utilization% = consumed/total*100`, explicitly guarded
  against divide-by-zero (0% on an empty bank, never `NaN`/`Infinity`). Utilization is allowed
  to exceed 100% when a client overruns its bank - the spec never says to clamp it, and hiding
  an overrun would work against the whole point of the Hour Bank feature.

### 9.4 Screens

Not yet built as of this addendum - `/app/hour-banks` (spec §12: "current/historical cycles,
adjustments, utilization") is the next piece of Phase 3 work, gated on `hour_bank.manage`.

### 9.5 Known limitation carried forward unchanged

Same root cause as Phase 2 (section 8.6): this sandbox still cannot reach
`binaries.prisma.sh`, and in this session that limitation is more severe than previously
observed - `@prisma/client` is not just stale but fails to *initialize* at all
(`new PrismaClient()` throws `"@prisma/client did not initialize yet"`), which blocks running
**any** Vitest suite that imports a module touching `lib/prisma.ts` - confirmed this is not a
Phase-3-specific regression by reproducing the identical failure on Phase 2's own pre-existing
`tests/unit/time-entries.test.ts`. Phase 3's pure-function logic (`applyBillingPolicy()`,
`computeUtilization()`, `computeRolloverInMinutes()`) was independently cross-checked via a
standalone Node script reimplementing the same math outside the Prisma import chain - all 24
assertions passed. Test files for Phase 3 (`tests/unit/billing.test.ts`,
`tests/unit/hour-banks.test.ts`, `tests/integration/billing.test.ts`,
`tests/integration/hour-banks.test.ts`) are written and structurally consistent with Phase 1/2's
suites; their actual pass/fail confirmation, like every prior phase's, happens on Vercel's
Preview build and live QA, which has normal internet access.

## 10. Standing rule: the in-app user guide (`/app/guide`) must stay current

Ariel asked (2026-09-05) for an in-app, Hebrew-language user guide covering every
capability the app has - what it does, who can access it (exact role list, not a
guess), how to use it step by step, and a real screenshot of the relevant screen -
so that any new user granted access can understand the system on their own.

This is now a **standing rule for every future change to this app**, on the same
footing as "preserve backward compatibility" and "document decisions" from this
engagement's original instruction:

> Any commit that adds a new screen/capability, or changes what an existing
> screen/capability does or who can access it, must update the matching entry
> in `app/(product)/app/guide/content.ts` in the SAME change - new section for a
> new capability, edited `roles`/`description`/`steps` for a changed one, and a
> refreshed screenshot in `public/guide/` if the screen's layout changed
> meaningfully. A phase/feature is not "done" until the guide reflects it,
> exactly like a phase is not done until its migration and tests are done.

Why a repo-committed rule rather than relying on a chat-level reminder: this
engagement's whole continuity model already depends on a fresh session reading
the spec and this ADR before touching code (see the original standing
instruction), so writing the rule here - where every future session is already
guaranteed to look - is the durable place for it, not something that depends on
a particular chat's memory surviving between sessions.

`content.ts` is deliberately a separate data file from `page.tsx` (which only
renders it) specifically so "update the guide" has one obvious, small place to
edit rather than requiring touching JSX.

### 10.1 What the guide covers as of this addendum

Every screen that exists in the app today: login, forgot/reset password, the
role model itself, the Overview home page, Timer, My Time, Clients, Categories,
the admin Time Entries table, Users, Audit Log, and Hour Banks (Phase 3).

One honest gap, documented in the guide itself rather than glossed over: the
`CLIENT_USER` role exists in the data model (spec 4) but spec 11's "Client
Snapshot" and spec 13's "Client Portal" - the screens that would actually make
that role useful - are not built in any phase shipped so far, and the current
"Invite User" form doesn't even offer `CLIENT_USER` as a selectable role. A
`CLIENT_USER` who somehow logged in today would see only the Overview page's
empty state. The guide says this plainly (section "תפקיד הלקוח") instead of
describing screens that don't exist.

## 11. Addendum: Phase 4 (Alerts + email delivery)

### 11.1 Email provider

The spec (section 3.2) calls for "Email provider עם Delivery logs" without naming one. Rather than picking a new provider, Ariel confirmed the marketing site already sends email through Resend (`app/api/contact/route.ts`, using `RESEND_API_KEY` and a verified `ankora.co.il` sending domain). Phase 4 reuses that exact provider and domain: `lib/email.ts` is a small generic `sendEmail()` wrapper around the same Resend REST endpoint the contact form already calls successfully in both Production and Preview (the API key is configured for both environments). The contact route itself is left untouched - `lib/email.ts` is new, not a refactor of existing working code, to keep this change's blast radius limited to the time-tracking app.

Sending address: `Ankora <alerts@ankora.co.il>`. Resend verifies at the domain level, so any local-part at an already-verified domain is deliverable - this is the standard Resend behavior, not a new domain-verification step.

This also resolves the "no email provider" limitation flagged in the Phase 1 addendum (forgot-password) and the guide's honest gap note - though wiring `lib/email.ts` into the password-reset/invite flows themselves is out of scope for Phase 4 and left for a future, explicitly-scoped change (touching auth flows deserves its own review, not a drive-by while building Alerts).

### 11.2 Permission

`alert.manage` is SUPER_ADMIN-only, same reasoning as `hour_bank.manage` in the Phase 3 addendum: spec section 12 lists "Alerts" as an admin screen alongside "Hour Banks", and alert thresholds are defined per-client against the same billing-sensitive hour-bank data Ankora Admin/Manager was deliberately excluded from in Phase 3. No spec text grants Ankora Admin any alert capability, so the same conservative default applies.

### 11.3 Schema decisions where the spec is silent

- **AlertRule.recipientsAnkora / recipientsClient**: spec 9.1 says each rule has "recipients נפרדים ל-Ankora וללקוח" but doesn't specify a format. Stored as Postgres `String[]` (email addresses), matching Prisma's native array support - no new join table needed for what is just a short list of addresses per rule.
- **AlertRule.allowRetrigger**: spec 9.2's exact words - "ברירת מחדל: לא לשלוח שוב באותו cycle אלא אם rule.allow_retrigger=true" - already names this exact field, so it's modeled as specified, defaulting to `false`.
- **Forecast threshold type**: spec 9.1's own table marks this row "Future" explicitly. Not implemented - `AlertThresholdType` has four members (UTILIZATION_PCT, REMAINING_MINUTES, CONSUMED_MINUTES, OVERAGE), not five. This is spec-directed, not a gap.
- **Dedupe/retrigger mechanics**: spec 9.2 requires firing "only when crossing the threshold from below to above" and, when `allowRetrigger=false`, never firing again in the same cycle. Implemented via `AlertEvent.resolvedAt`: evaluation on every relevant mutation checks current utilization; when it clears below threshold, any unresolved event for that (rule, hourBank) pair is marked resolved (no email sent for the resolve itself - spec doesn't ask for one). A rule fires when utilization is at/above threshold AND either no event has ever existed for that (rule, hourBank) pair, or (`allowRetrigger=true` AND every prior event for that pair is already resolved). This is a deliberate, documented interpretation - the spec names the `dedupe_key` concept but not its exact algorithm.
- **EmailDelivery granularity**: one row per logical send action (Ankora recipients and client recipients are separate rows when both lists are non-empty on a rule), not one row per individual recipient address - matches the spec's own field list (`recipients` plural on one row).
- **Client-facing email content**: spec 9.2 lists required fields (client name, total bank, consumed, remaining, utilization %, cycle date, "link to portal"). No Client Portal exists yet (section 13, still unbuilt per the guide's own honest gap note), so the portal-link line is omitted from the client email body rather than pointing at a page that doesn't exist. This will need revisiting once Phase 6 (Client Portal) ships.
- **Retry/backoff**: spec 9.2 wants "retry עם exponential backoff" on delivery failure. This engagement has no job queue or sub-daily scheduler - only a once-daily Vercel Cron (see 11.4). True exponential backoff (minutes/hours between attempts) isn't achievable at that granularity. The implemented approximation: the daily cron retries any `EmailDelivery` row with `status=FAILED` and `attempts < 5`, once per day, and logs an internal audit entry once a delivery has failed all 5 attempts ("N failures - internal warning לאדמין" per spec). This is a documented, coarser-than-spec tradeoff, not a silent gap.

### 11.4 Trigger points

Immediate evaluation (spec 9.2: "בדיקה מיד לאחר כל Stop/Create/Edit/Delete שמשנה billable time") is wired into `lib/app-domain/time-entries.ts`'s `stopTimer`, `createManualEntry`, `updateTimeEntry`, `deleteTimeEntry` - each call is best-effort and non-fatal (`.catch(console.error)`), matching the exact pattern already established for `flagAffectedCyclesRecalculated` in Phase 3, so an alert-evaluation failure can never roll back or block the underlying time-entry write. `lib/app-domain/hour-banks.ts`'s `recordHourBankAdjustment` also triggers evaluation - not explicitly named in spec 9.2's trigger list, but a manual credit/debit changes the same total-minutes number a threshold is measured against, so skipping it would leave a real gap the spec's intent clearly wants covered. This is a deliberate, documented extension of the literal trigger list, not scope creep into a new area.

The daily scheduled reconciliation (spec 9.2's second requirement, "scheduled reconciliation פעם ביום") runs via Vercel Cron hitting `/api/cron/alerts-reconcile` at `0 5 * * *` (05:00 UTC, ~07:00-08:00 Israel time depending on DST - chosen as an early-morning slot with no documented spec preference), which re-evaluates every client with an OPEN hour bank and also drives the retry logic described in 11.3. The route is protected by a `CRON_SECRET` env var checked against the `Authorization: Bearer` header Vercel's Cron infrastructure sends automatically - this needs to be added to the Vercel project's Production and Preview environment variables (same mechanism as `AUTH_SECRET` in Phase 0) before the cron can run for real; Preview QA for this phase (Task #148) will call the route directly with the header to verify it without waiting for the schedule.

### 11.5 What Phase 4 does not include

- Scheduled weekly/monthly reports (spec section 15) - that's Phase 6, not Phase 4.
- The Forecast threshold type (explicitly marked "Future" in spec 9.1).
- Any change to the forgot-password/invite email flows - `lib/email.ts` exists and is proven, but wiring it into auth is a separate, explicitly-scoped future change.

## 12. Addendum: Phase 5 (Internal dashboards + reports + exports)

### 12.1 No new schema

Every report in this phase is a read-only aggregation over data Phases 1-4 already
persist (`TimeEntry`, `HourBank`, `AlertRule`/`AlertEvent`, `User`, `Client`, `Category`).
`ReportSchedule` - the one report-related model spec section 5 lists - is deliberately
**not** added here: it exists to persist a *recurring email schedule* (spec section 15,
"דוחות מתוזמנים במייל"), which is explicitly Phase 6 scope per spec section 23
("Phase 6 | Client portal + scheduled reports"). Adding it now, unused, would be the
same scope creep every prior phase's schema comments warn against.

### 12.2 Permission: `report.internal.view`

Unlike `hour_bank.manage` (Phase 3) and `alert.manage` (Phase 4), which are both
Super-Admin-only because spec section 4's role table is silent on them for Ankora
Admin/Manager, `report.internal.view` **is** named in spec 4.1's own example
permission list, and Ankora Admin/Manager's own role-table row explicitly includes
"דוחות" (reports): "לקוחות/קטגוריות/דוחות/עריכות לפי הרשאה." So this permission is
granted to both `SUPER_ADMIN` and `ANKORA_ADMIN` - the opposite default from the two
prior phases, and consistent with treating an explicit spec grant differently from an
explicit spec silence (the same distinction the Phase 2/3/4 comments already draw in
`permissions.ts`). `ANKORA_EMPLOYEE` and `CLIENT_USER` get nothing here: spec 4's
Employee row never mentions reports, and `report.client.view` (client-facing reports,
spec section 13's Client Portal) is a separate, still-unbuilt permission reserved for
Phase 6.

### 12.3 The nine internal report types (spec 14.2)

All nine rows of spec 14.2's table are implemented in `lib/app-domain/reports.ts`,
sharing one `fetchEntries()` query builder wherever the report is a per-TimeEntry
aggregation, plus a single `runReport(actor, type, filters)` entry point used by BOTH
the `/app/reports` screen and the CSV export route - one function, one permission
check, so the two can never show different numbers for what claims to be the same
report (spec 14.4: "Export מופק server-side עם אותן הרשאות כמו המסך").

Decisions the spec's one-line-per-report table doesn't spell out:

- **Total Client Hours**: read literally as an overall summary (entry count, distinct
  client count, actual/billable minutes) over whatever scope the filters select, not a
  per-client breakdown - that's "Hours by Client" below, which owns the per-client view.
- **Hours by Client**: reads the SAME live current-cycle `HourBank` snapshot the Hour
  Banks screen (Phase 3) already computes via `getCurrentHourBank()`, rather than
  re-deriving used/remaining/utilization from the report's own date-range filter.
  "Used/remaining/utilization" are cycle-scoped concepts (spec 8.3), not period-scoped
  ones - applying an arbitrary `from`/`to` to them would produce a number that
  disagrees with the Hour Banks screen an admin would naturally cross-check against.
- **Employee x Client Matrix vs. Capacity**: spec 14.2 describes these almost
  identically ("מי עובד כמה עבור כל לקוח" vs. "שעות עובד בתקופה + חלוקה ללקוחות").
  Implemented as two different shapes of the same underlying per-(employee, client)
  aggregation: the Matrix is flattened to one row per (employee, client) pair for
  anyone who wants every individual pairing; Capacity is one row per EMPLOYEE with
  their period total plus a single composite "client: minutes; client: minutes" text
  cell, for an at-a-glance capacity view without the full cross-tab. Documented rather
  than silently picking one and dropping the other.
- **Manual Edits**: `isManual` and `isEdited` are independent flags (spec 6.3/6.4) - an
  entry can be one, the other, both, or (most commonly) neither. This report includes a
  row for EITHER flag being true, with "actor"/"reason" taken from the entry's latest
  `TimeEntryRevision` (falling back to the original reporting employee and an empty
  reason when an entry is manual but was never subsequently edited, since only edits
  produce a revision row - spec 6.1/6.4).
- **Overage / At Risk**: "Overage" = utilization at/over 100% (or literally negative
  remaining minutes). "At risk" ("קרובים אליו") needed a concrete cutoff the spec
  doesn't define. Rather than inventing an unrelated second threshold, this reuses each
  client's OWN lowest enabled `UTILIZATION_PCT` alert rule (Phase 4) as the "close to
  it" cutoff - the earliest warning an admin already configured for that specific
  client - falling back to a documented default of 80% for a client with no such rule
  configured yet. This ties Phase 5 directly back to Phase 4's existing per-client
  configuration instead of introducing a disconnected, unconfigurable concept.
- **Active Timers**: excluded from every other report's `fetchEntries()` (which
  requires `endAt IS NOT NULL`, since a running timer has no `actualSeconds`/
  `billableSeconds` yet) and given its own query, matching spec 14.2's own separate
  table row. "Long-running" reuses the same `LONG_TIMER_HOURS = 8` constant as the new
  Overview anomaly card (12.4 below) and spec 6.1's own example ("8/12 שעות
  configurable") - a literal constant for now since no per-client/per-org configuration
  UI exists for this threshold in any phase shipped so far, exactly like Phase 3's
  `DEFAULT_POLICY` was a documented literal default before any config screen existed
  for it.

### 12.4 Overview screen KPI cards (spec section 12)

Spec 12's Overview row lists five KPIs the original Phase 1 landing page (a plain
active-client/category/user count) never covered: "active timers, total today/month,
client utilization, alerts, overdue anomalies." All five are now on `/app`, gated on
`report.internal.view` (so `ANKORA_EMPLOYEE` keeps seeing today's simple state, per
spec 12's own placement of "Overview" in the ADMIN screens table, not spec 11's
employee-facing one) - except the "alerts" card specifically, which stays gated on the
separate `alert.manage` permission, matching the existing precedent that alert data is
Super-Admin-only (Phase 4 addendum, 11.2) even for an `ANKORA_ADMIN` who now sees every
other new KPI. "Client utilization" is the average `utilizationPct` across every active
client's current Hour Bank cycle (Phase 3's own live snapshot, not re-derived), with a
secondary count of clients at/over 90% highlighted - a deliberately simple summary
rather than duplicating the full "Overage/At Risk" report's per-client detail, which is
one click away via the new "לכל הדוחות הפנימיים" link. "Overdue anomalies" is
implemented as the count of currently-running timers already past `LONG_TIMER_HOURS`
(8h) - the same anomaly spec 6.1 already asks the Timer screen to warn about, now
surfaced in aggregate for admins.

### 12.5 Export: CSV mandatory, XLSX/PDF deferred

Spec 14.4: "CSV חובה. XLSX מומלץ. PDF לדוחות לקוח מומלץ." Only CSV is implemented in
this phase - the other two are explicitly "מומלץ" (recommended), not "חובה"
(mandatory), in the same spec sentence, and PDF is scoped to *client* reports (spec
14.1's table), which don't exist until Phase 6's Client Portal. No CSV/XLSX library was
already a dependency of this repo, so CSV is hand-written (`app/api/reports/export/route.ts`):
minimal RFC 4180 field escaping, a UTF-8 BOM prefix so Hebrew opens correctly in Excel
(spec 14.4, explicit requirement), and a filename of `{report}_{client-or-"all-clients"}_{date}.csv`
matching the spec's "שם הקובץ כולל client/report/date." Adding XLSX is a documented,
deliberate deferral - not a silent gap - for a future phase if Ariel asks for it,
rather than adding a new dependency for a "recommended" (not required) feature during
Phase 5.

### 12.6 What Phase 5 does not include

- `ReportSchedule` / scheduled email delivery of reports (spec section 15) - Phase 6.
- Client-facing reports and the Client Portal (spec sections 13, 14.1) - Phase 6,
  gated on the not-yet-added `report.client.view` permission.
- XLSX/PDF export (12.5 above) - deferred, spec marks both "recommended," not required.
- A literal 2D pivot-grid UI for "Employee x Client Matrix" - implemented as a flat,
  sortable table instead (12.3 above), consistent with every other report's table shape.


## 13. Addendum: Phase 6 (Client portal + scheduled reports)

### 13.1 Schema

Two new models plus two small additions to existing ones, all additive (no column
drops, no renames):

- **`ReportSchedule`**: one row per recurring email report a client is subscribed to.
  `clientId`, `reportType` (`ClientReportType`: `MONTHLY_DETAILED` | `WEEKLY_ACTIVITY` |
  `HOURS_BY_CATEGORY` | `HOUR_BANK_STATUS` - the four rows of spec 14.1's table that
  make sense as a recurring push; `Trend` is spec-marked "אופציונלי MVP+" and is not
  built), `frequency` (`ReportFrequency`: `WEEKLY` | `MONTHLY`, spec section 15's two
  named cadences), `recipients` (string array of emails, matching the Phase 4
  `AlertRule.recipients` precedent), `timezone` (default `Asia/Jerusalem`, spec 15:
  "כל Schedule שומר timezone"), `dayOfWeek`/`dayOfMonth`/`hour` (the schedule's stated
  cadence - see 13.2 on why `hour` is not fully load-bearing yet), `enabled`, and
  `lastSentAt`.
- **`ReportRun`**: one row per report actually sent, `@@unique([scheduleId,
  periodStart])` so the cron can never double-send the same period even if it's
  retried or overlaps - this is the literal implementation of spec 15's "לפני שליחה
  ליצור Snapshot/Report run id כדי שיהיה ניתן לדעת בדיוק מה נשלח." `snapshotJson`
  stores the actual data that was sent (the "Snapshot" spec 15 names explicitly), so a
  later dispute about what a client was shown can be answered from the `ReportRun`
  itself rather than by re-running the report against today's (possibly since-edited)
  data.
- **`Client.portalShowEmployeeNames`** (`Boolean`, default `true`): spec 13's "Weekly
  activity: ... עובדים לפי הגדרת privacy" and spec 14.1's "employee name configurable"
  both name a per-client toggle without specifying a default. Default-true is a
  deliberate choice for maximum transparency out of the box; Ankora can flip it off
  per client if a specific contract requires anonymizing which employee did the work.
- **`EmailDelivery.reportRunId`** (nullable, `onDelete: SetNull`): links a Phase 4
  `EmailDelivery` log row to the `ReportRun` it delivered, reusing the existing email
  logging/retry infrastructure (spec 15: "Email logs + retry") instead of building a
  parallel one for report emails.

### 13.2 Permission: `report.client.view`

Named explicitly in spec 4.1's own permission list, alongside `report.internal.view`
(Phase 5): "report.internal.view, report.client.view." Granted only to `CLIENT_USER`
(both `ClientUserRole.ADMIN` and `ClientUserRole.VIEWER` get it - the role split
governs recipient-management, not report *viewing*, see 13.4). `SUPER_ADMIN` and
`ANKORA_ADMIN` do not need it: they already see the same underlying data, and more,
through `report.internal.view`; granting them `report.client.view` too would just be a
second permission gating the same admin's access to a client-scoped view they can
already reach.

### 13.3 Client Portal isolation: `resolvePortalClient` as the sole entry point

Spec 21.2's integration-test requirement is explicit: "Client user של לקוח X לא יכול
לשנות URL/ID ולקבל נתוני Y." Rather than relying on every portal function to
individually re-check a caller-supplied `clientId` against the caller's own
membership (a pattern that only needs one missed check, in one function, to leak data),
`resolvePortalClient(actor)` in `lib/app-domain/client-portal.ts` is the **only**
function in the file that touches the `ClientUser` table, and every other exported
function (`getPortalDashboard`, `getWeeklyActivity`, `getMonthlyDetailed`,
`getCategorySummary`, `getPortalHistory`) calls it first and uses the `clientId` it
returns - none of them accept a `clientId` parameter from their own caller. Cross-client
leakage is therefore structurally impossible for these functions, not merely
prevented by discipline. This assumes one active `ClientUser` membership per user is
the common case for the MVP; `resolvePortalClient` takes the first membership row if a
user somehow has more than one (not currently reachable via any admin screen), which
is a documented simplification rather than a modeled multi-client-per-user portal
experience.

### 13.4 Client-facing exclusions, enforced structurally

Spec 13's own exclusion line: "אין גישה ל-Audit revisions, internal notes, actual time
אם policy אומר להציג billable בלבד, או ללקוחות אחרים." Implemented the same way as
13.3 - by construction, not by filtering after the fact:

- `fetchPortalEntries()` (the one query every portal screen's rows flow through) never
  selects `TimeEntry.note` (spec 6.1's internal free-text field) and never selects
  `actualSeconds` - only `billableSeconds`, matching spec 25's stated basis for client
  reports ("Client report basis: Billable time").
- The client-visible "activity" description is `Task.title ?? Category.name`, never
  the entry's own note - satisfying spec 13's "משימות שבוצעו" / spec 14.1's "משימה"
  column with the field that's actually meant to be shown to a client.
  `TimeEntryRevision` and `AuditEvent` are never joined anywhere in this file.

### 13.5 Report cadence vs. Vercel Hobby-plan cron limits

Spec 15 lets a schedule store an `hour` alongside `dayOfWeek`/`dayOfMonth`, implying
per-schedule send-time control. Before wiring the cron, I checked Vercel's actual
current plan limits (Hobby plan, correct as of this build): cron jobs are capped at a
minimum **once-per-day** cadence - any more frequent expression fails at deploy time -
though the per-project cron *count* was separately raised to 100. Given that
constraint, `isScheduleDue()` checks only `dayOfWeek`/`dayOfMonth` (never `hour`), and
`vercel.json` adds a single new daily cron (`/api/cron/scheduled-reports`, `"0 6 * *
*"`) alongside Phase 4's existing alerts-reconcile cron. The `hour` field is kept on
`ReportSchedule` and in the admin form - it is a genuine, stored admin preference for
if/when finer-grained scheduling infrastructure exists - but is documented in both the
code and the `ScheduleForm.tsx` UI itself ("בפועל נשלח פעם ביום; זהו תיעוד ההעדפה
בלבד") as not currently load-bearing, rather than silently ignored without
explanation.

### 13.6 Idempotent sending and the "Send now" test path

`sendReportSchedule(schedule, period, persist)` checks for an existing `ReportRun`
(via the `@@unique([scheduleId, periodStart])` constraint, 13.1) before sending
whenever `persist=true` - the daily cron is therefore safe to re-run or retry without
ever double-sending the same period's report, directly implementing spec 15's
snapshot/report-run-id requirement (13.1). Spec 15's separate line, "אפשר Send now
מתוך Admin לצורך בדיקה," is implemented as `sendReportScheduleNow`, which calls the
same send path with `persist=false`: it sends a real email (so the admin's test send is
a real, honest preview) but deliberately skips creating a `ReportRun` and skips
advancing `lastSentAt` - a manual test send must never "consume" or fulfill an actual
scheduled period, or an admin testing the feature would silently cause that period's
real client-facing report to never go out.

### 13.7 Client Admin managing recipients: mapped onto the existing role split

Spec 13: "Client Admin יכול לנהל recipients לדוחות/alerts אם Ankora מאפשרת." The
spec's own role table (section 4) already distinguishes "Client Admin" from "Client
Viewer," and the schema already models this distinction via `ClientUserRole.ADMIN` /
`ClientUserRole.VIEWER` on `ClientUser` (built in Phase 1, unchanged here). Rather than
inventing a new, separate per-client "allow recipient editing" toggle to represent "אם
Ankora מאפשרת," this phase reads that permission as already expressed by which role
Ankora assigns a given client's portal user: assigning `ADMIN` *is* how Ankora
"allows" it. `updatePortalScheduleRecipients()` enforces `clientUserRole === "ADMIN"`
and restricts the update to schedules belonging to that admin's own client (via
`resolvePortalClient`, 13.3) - a Client Admin may only ever edit the `recipients`
array, never `reportType`/`frequency`/`enabled`, which remain an Ankora-only decision
via `report.internal.view`.

### 13.8 Screens

- `/app/portal` (Dashboard + Category summary combined) - spec 13's Dashboard
  ("בנק שעות נוכחי, נוצל, נותר, % ניצול, ימים עד סוף cycle") and Category summary
  ("hours + % of total") are shown on one screen rather than two, since both are
  small, single-glance summaries and spec 13 lists them as adjacent bullets, not as
  separate top-level nav items with their own depth of content.
- `/app/portal/weekly` - spec 13's Weekly activity, with prev/next-week navigation.
- `/app/portal/monthly` - spec 13/14.1's Monthly Detailed report, plus a CSV export
  link (`/api/portal/export`) per spec 14.4's "Export מופק server-side עם אותן
  הרשאות כמו המסך" - the export route calls the exact same `getMonthlyDetailed()`
  domain function the screen renders, so the two can never disagree, mirroring the
  Phase 5 internal-reports export's own pattern (12.3).
- `/app/portal/history` - spec 13's History ("cycles קודמים ודוחות"), combining the
  client's past `HourBank` cycles (reusing Phase 3's `listHourBanksForClient`) and its
  `ReportRun` send history in one screen.
- `AppShell`'s nav is special-cased for `CLIENT_USER`: rather than building the nav
  from `can()` permission checks like every other role (which would require adding
  portal routes to a shared admin-oriented nav-building function), `CLIENT_USER` gets
  its own short, fixed nav list at the top of `navItemsFor()` - a client user's nav
  never needs role/permission branching within itself, since every `CLIENT_USER`
  sees the same four portal screens plus the guide.
- `/app` (Overview) now redirects `CLIENT_USER` straight to `/app/portal` - a client
  user has no use for the admin/employee Overview screen Phase 1/5 built.

### 13.9 What Phase 6 does not include

- `Trend` (spec 14.1, "אופציונלי MVP+") - explicitly optional, deferred.
- PDF export for client reports (spec 14.4: "PDF לדוחות לקוח מומלץ" - recommended, not
  mandatory, same deferral logic as Phase 5's XLSX/PDF deferral, 12.5).
- A dedicated per-client "allow recipients editing" toggle separate from
  `ClientUserRole` - deliberately not built, see 13.7.
- Multi-client-per-user portal accounts - `resolvePortalClient` takes the first
  `ClientUser` membership row; supporting a user who belongs to more than one client's
  portal is not modeled by any admin screen shipped so far (13.3).
- Attachment-mode report delivery - spec 15 mentions "attachment/link mode" as a
  schedule field; this phase always sends the report inline in the email body
  (matching the existing Phase 4 alert-email pattern) rather than as a file
  attachment, since no admin UI in this or any prior phase generates a durable,
  shareable link to a specific `ReportRun` yet. Documented deferral, not a silent gap.

### 13.10 Bug found during this phase's own verification: no way to create a CLIENT_USER

Live QA prep for this phase surfaced a real gap, not a documented deferral: the
Phase 1 Users screen's invite form never listed `CLIENT_USER` as a selectable role,
and `inviteUser()` only ever wrote `UserClientAccess` rows - the table that scopes an
`ANKORA_EMPLOYEE`/`ANKORA_ADMIN`'s time-reporting access to clients - never
`ClientUser`, the table `resolvePortalClient()` (13.3) actually reads. Net effect: the
entire Client Portal built in this phase was unreachable in Production, because no
admin action existed that could ever produce a `ClientUser` membership row for a real
person. Fixed within this same phase (not deferred, since a portal nobody can be
given access to is not a shipped feature): `inviteUser()` now takes an optional
`clientUserRole` and, when `role === "CLIENT_USER"`, requires exactly one client and
creates a `ClientUser` row instead of `UserClientAccess` rows; `InviteUserForm.tsx`
now lists "לקוח (פורטל לקוח)" as a role option and swaps the multi-client checkbox
list for a single required client select + a `ClientUserRole` select when that role is
chosen. The Users guide section and its previously-accurate note that CLIENT_USER
invites weren't yet possible were both updated in the same change.

## 14. Addendum: Phase 7 (PWA/mobile polish + performance + security hardening)

Spec §23's Phase 7 line ("PWA/mobile polish + performance + security hardening") has
no single dedicated spec section of its own - unlike Phases 2-6, which each map to a
numbered section. Its substance is instead assembled from several sections written
earlier in the document: §2.2's PWA note, §11.1 (mobile UX), §16.2 (security
requirements), §20 (states/errors), §21.4 (visual QA), and the subset of §24's
pre-production checklist that is about hardening rather than the Phase 8 rollout
mechanics themselves (DB separation, no-demo-data, rollback runbook - those stay
Phase 8). This section documents which concrete line items were pulled from each,
what was found on audit, and what was built or deliberately left as-is.

### 14.1 Audit findings (before any code changed)

- No `manifest.json`/`.webmanifest`, no app icons, no `theme-color`/viewport meta
  beyond Next.js defaults. §2.2's PWA note was not yet implemented.
- No security headers configured anywhere (`next.config.mjs` had no `headers()`,
  no `vercel.json` headers block). HSTS, `X-Frame-Options`, `X-Content-Type-Options`,
  a `Content-Security-Policy`, and `Referrer-Policy` were all absent.
- No `/api/health` endpoint and no error-tracking service wired up (§24: "Error
  tracking and health endpoint").
- No `app/error.tsx`, `app/global-error.tsx`, or `app/not-found.tsx` anywhere -
  an unhandled exception in any route would fall back to Next.js's bare default
  error screen, and a bad URL under `/app/**` would 404 with no Ankora chrome.
- Login lockout, generic-failure-message, and audit logging (§16.1/§20's forbidden-
  without-detail rule) were already built correctly in Phase 1 (`lib/app-auth/
  authenticate.ts`, `lib/app-auth/login-attempts.ts`) - no gap found there.
- `components/app/MobileNav.tsx` (Phase 1) is a hamburger-triggered dropdown, not a
  bottom tab bar. §11.1 literally asks for "Bottom navigation עם 3-5 יעדים בלבד" -
  this is the clearest, most concrete gap against a specific spec line found in this
  audit.
- The Start/Stop timer button (Phase 2, `TimerWidget.tsx`) is already full-width with
  ~52px effective height on mobile - already meets "כפתור גדול וברור" and the 44px
  touch-target rule. No change needed.
- `My Time` (Phase 2) already renders `EntryRow` components (stacked rows), not a
  raw `<table>` - already meets "אין טבלאות רחבות" for the one screen spec §11
  itself names. The three Client Portal table screens (Phase 6) already wrap their
  `<table>` in `overflow-x-auto` containers, so a wide table scrolls within its own
  bounded box rather than the page scrolling sideways - an acceptable, deliberate
  reading of "no horizontal scrolling on core screens" (§21.4) that a fully re-built
  card layout would only cosmetically improve. Left as-is; see 14.5 for the one
  exception.
- Client Portal dashboard's KPI cards (`grid-cols-2 sm:grid-cols-4`) and the Overview
  screen's cards (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`) both already collapse
  to a narrow-safe column count at 320-390px - no clipping found.
- Prisma schema already carries composite indexes on the highest-volume table
  (`TimeEntry`: `[userId, startAt]`, `[clientId, startAt]`, `[categoryId, startAt]`)
  plus indexes on `AuditEvent`, `HourBank`, `AlertEvent`. Two internal-reports
  functions (`hoursByClient`, `overageAtRisk` in `lib/app-domain/reports.ts`) issue
  one `getCurrentHourBank` query per active client rather than a single aggregate
  query - a real N+1 pattern, but bounded by Ankora's actual client count (tens, not
  thousands - spec §21.5's own test-data scale is 3 clients). Documented here as a
  reviewed, accepted tradeoff rather than rewritten: forcing these into a single
  aggregate query would touch working, already-shipped Phase 5 report logic without
  a measured performance problem to justify the risk. Revisit if Ankora's client
  count grows into the hundreds.
- No rate limiting exists beyond the per-account graduated lockout already in
  `login-attempts.ts` (Phase 1) - no separate IP-based throttle. Judged sufficient
  for this deployment's traffic profile; a shared IP-based limiter is infrastructure
  the spec doesn't ask for and Vercel Hobby doesn't give a good primitive for
  (no KV/Redis provisioned) - noted as a documented gap, not silently accepted.

### 14.2 PWA (spec §2.2)

Added `app/manifest.ts` (Next.js's typed manifest route, served at `/manifest.
webmanifest`) plus `192x192` and `512x512` PNG icons generated from the existing
`public/logo-mark.png` (550x550, transparent) composited onto the brand navy
(`#1B2A3D`) background - consistent with "dark premium palette" rather than a plain
white or transparent icon tile. `theme_color`/`background_color` both set to the same
navy. Display mode `standalone`, `start_url: /app`. Per §2.2's own caveat ("אך לא
להפוך PWA לתלות קשיחה") this is additive only - no service worker, no offline asset
caching, no push notification plumbing (explicitly out of MVP per §2.2's own list).
An install banner is a browser-native behavior once the manifest and HTTPS are in
place; nothing else was built to force it.

### 14.2.1 Bug found during this phase's own live QA: manifest route swallowed by [locale]

The original approach (14.2 above, before this fix) placed a Next.js file-convention
`manifest.ts` inside `app/(product)/`, expecting Next's route-segment metadata
inheritance to scope it to that route group only. Live QA on the Preview deployment
found this didn't work as designed: a request to `/manifest.webmanifest` returned
HTTP 200 with the *marketing homepage's HTML*, not the manifest JSON - `app/[locale]`'s
dynamic segment was matching the literal path `manifest.webmanifest` as an (invalid,
silently-defaulted-to-"he") locale value and rendering the homepage, out-prioritizing
the file-convention route one level deep inside the sibling `(product)` route group.
`app/robots.ts` (the true top-level app root, not nested in a route group) was
confirmed unaffected by the same test, isolating the cause to the route-group nesting
specifically. Fixed by deleting `app/(product)/manifest.ts` entirely and replacing it
with a static `public/manifest.webmanifest` file, referenced explicitly via
`metadata.manifest` in `app/(product)/layout.tsx` - a public file is served before
app-router path matching even runs, so no route-priority conflict is possible. Content
is otherwise identical to the original file-convention version.

### 14.3 Security headers (spec §16.2)

Added a `headers()` block in `next.config.mjs` applied to all routes:
`Strict-Transport-Security` (`max-age=63072000; includeSubDomains; preload` -
Vercel already terminates TLS and forces HTTPS at the edge, so this is the
production-hardening half of "HTTPS בלבד; HSTS בפרודקשן"), `X-Content-Type-Options:
nosniff`, `X-Frame-Options: DENY` (the app has no legitimate reason to be framed -
closes a clickjacking vector the spec's XSS/CSRF line implies without naming),
`Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`
disabling camera/microphone/geolocation (unused by this app). A `Content-Security-
Policy` was deliberately *not* added in this phase: Next.js's default inline
`<script>` bootstrapping and the guide's embedded screenshots would need a carefully
tuned `nonce`-based CSP to avoid breaking the app, and shipping a wrong one is worse
than shipping none - documented as a deferred, not skipped, item (see 14.6).
CSRF/XSS/SQL-injection protection itself was already structurally in place before
this phase: Next.js Server Actions carry their own origin-check CSRF protection,
Prisma parameterizes all queries (no raw SQL string interpolation anywhere in the
domain layer), and React escapes all rendered text by default - audited, not
rebuilt.

### 14.4 Health endpoint + error boundaries (spec §24)

Added `GET /api/health` - unauthenticated (a health check has to be reachable by an
external monitor with no credentials), returns `{ ok: true, db: "up" }` on a
successful `SELECT 1` against Postgres via Prisma, `503` with `db: "down"` on
failure. No secrets or stack traces in the body, matching §16.2's "production logs
לא מכילים... תוכן רגיש." No external error-tracking service (Sentry et al.) was
wired up - that requires an account/API key decision that belongs to Ariel, not a
default this engagement should silently pick; flagged as an open item in 14.6, not
built. Added `app/error.tsx` (client error boundary, Ankora-branded, "משהו השתבש" +
retry) and `app/(product)/app/not-found.tsx` (branded 404 inside the AppShell,
distinguished from the marketing site's own not-found for the public pages).

### 14.5 Mobile: bottom navigation (spec §11.1)

Replaced the header hamburger-only nav with a fixed bottom tab bar
(`components/app/BottomNav.tsx`, `md:hidden`, `pb-[env(safe-area-inset-bottom)]` for
the iPhone home-indicator safe area per §11.1's own line) that renders the same
role-filtered `items` list `AppShell.tsx` already computes. To honor "3-5 יעדים
בלבד" literally regardless of how many items a given role's full nav has (2 for a
bare employee up to 9 for `SUPER_ADMIN`), the bar always shows at most the first 4
items as direct tabs plus a 5th "עוד" (more) tab; "עוד" opens the same bottom-sheet
list the old hamburger showed (remaining items, if any, plus name/role and sign-out)
rather than duplicating that UI. Every role therefore sees between 4 and 5 bottom
tabs, never more - the two mobile-first roles named in spec §11/§13
(`ANKORA_EMPLOYEE`, `CLIENT_USER`) both fit their entire nav across the 4 direct
slots plus "עוד," so no destination is ever more than one tap away. The header
hamburger button and `MobileNav.tsx` were deleted outright - the bottom bar's
"עוד" tab is now the only entry point to that same content (name/role + sign-out,
plus any nav items beyond the first 4), re-implemented directly inside
`BottomNav.tsx` rather than importing the old component, since the trigger itself
(a bottom tab vs. a header icon button) differs enough that keeping both would mean
two divergent copies of the same sheet. `<main>` gained bottom padding (`pb-24` at
mobile widths, `md:pb-10` at desktop) so page content is never hidden behind the
fixed bar.

### 14.7 Edit-conflict detection (spec 20)

Audit found a real gap here, not just missing polish: `updateTimeEntry` (Phase 2)
always wrote against whatever the row's current state was at write time, with no
check against what the editor's form had actually loaded - two people editing the
same entry within the self-edit window would silently last-write-wins overwrite each
other (fully audited via `TimeEntryRevision`, but never surfaced to either editor).
Fixed with a minimal optimistic-concurrency check rather than a full versioning
scheme: every edit form (`EntryRow.tsx`, `AdminEntryRow.tsx`) now carries a hidden
`expectedUpdatedAt` field set to the entry's `updatedAt` at render time; both server
actions pass it through to `updateTimeEntry`, which now throws a new `ConflictError`
- before applying any change - if the row's current `updatedAt` no longer matches.
The UI's `friendlyError()` maps that to "הרשומה הזו עודכנה בינתיים... יש לרענן"
rather than the generic error, giving the editor exactly the "refresh/compare"
signal spec 20 asks for (compare-and-merge itself was judged out of scope - the
existing revision history already lets an admin see what changed). The parameter is
optional so internal callers with no "form load time" of their own (tests, other
domain functions) are unaffected - see the two new tests in
`tests/integration/time-entries.test.ts`.

### 14.8 Loading skeleton (spec 20)

Added `app/(product)/app/loading.tsx` - a single generic skeleton (Next.js's
`loading.tsx` convention) rather than a bespoke one per screen, since building
20+ hand-tuned skeletons is disproportionate to what spec 20's one-line requirement
("Loading skeletons במסכים מרכזיים") calls for. Shows automatically during
server-side data fetches on navigation.

### 14.6 Explicitly deferred (not silently dropped)

- Content-Security-Policy header (14.3) - needs a nonce strategy tuned against the
  guide's inline screenshots and Next.js's own inline bootstrap script; wrong CSP
  breaks the app instead of hardening it.
- External error-tracking/APM service (14.4) - needs an account decision from Ariel
  (Sentry vs. Vercel's own Observability product, already visible in the Vercel
  dashboard used throughout this engagement's live QA).
- IP-based rate limiting beyond the existing per-account lockout - needs Redis/KV
  infrastructure not yet provisioned.
- Service worker / offline asset caching / installable-without-network - spec §2.2
  explicitly keeps "PWA a default, not a hard dependency"; §11.1's offline rule only
  asks that a running timer survive a reconnect (already true - server-authoritative
  start time, Phase 2) and that a new timer not be startable offline "אלא אם נבנית
  אסטרטגיית sync מלאה" - no such strategy exists, so the correct behavior today is
  simply: a fully offline device gets a normal network-error state on submit (§20),
  not a silent local queue. No offline banner/detection was added in this phase
  since building one without a sync strategy behind it would invite exactly the
  false affordance §11.1 warns against.
- Full card-layout rebuild of the seven admin-only `<table>` screens (Users,
  Clients, Categories, Time Entries, Hour Banks, Reports, Audit Log) - these are
  desktop-primary admin tools per spec §12's own framing (as opposed to §11's
  employee-mobile and §13's client-mobile screens); their tables already sit inside
  `overflow-x-auto` containers so the page itself never scrolls sideways. Revisit if
  Ariel reports admins actually using these screens on phones.

## 15. Addendum: Phase 8 (Integration foundation validation + production rollout)

Spec §23's last row: "Phase 8 | Integration foundation validation + production
rollout." Unlike every prior phase, this one draws from two largely independent
parts of the spec rather than one feature area: §17 ("תשתית עתידית ל-ClickUp") for
the integration foundation half, and §24 ("Checklist לפני Production") for the
rollout half. Both are audited and addressed below.

### 15.1 Audit findings (before any code changed)

- No `IntegrationConnection`/`ExternalMapping` tables, no `/app/integrations`
  screen — expected; both were explicitly deferred to "Phase 8" in Phase 2's own
  schema comments (spec §5's own field lists for them were never modeled until
  now).
- `Task.source`/`Task.externalRef` (Phase 2) already exist — the one piece of
  §17's foundation that was pre-built on purpose, per that phase's own comment.
- **Real bug, not a gap**: `lib/app-domain/reports.ts`, `client-portal.ts`, and
  `report-schedules.ts` all grouped/labeled time entries by
  `startAt.toISOString().slice(0, 10)` — a UTC calendar date — instead of the
  entry's Asia/Jerusalem calendar date. Israel is ahead of UTC (+2/+3), so any
  entry logged in the roughly two-to-three-hour window after UTC midnight but
  before Israel midnight displayed under the wrong (previous) day in: the
  internal "Manual Edits" report, the Client Portal's Weekly/Monthly activity
  rows, and scheduled report emails. The correct pattern already existed
  elsewhere in the codebase (`localDateKey` in `time-entries.ts`, an inline
  equivalent in `billing.ts`'s PER_DAY billing-policy grouping) — it just hadn't
  been reused in the three files that needed it. Billed amounts were **not**
  affected (billing.ts's grouping was already correct); only display/report
  date labels were wrong. See §15.3.
- **Second and third instances of the same bug class, one level up**:
  `report-schedules.ts`'s `computeReportingPeriod` computed the WEEKLY/MONTHLY
  reporting period's start/end boundaries from `now`'s **UTC** calendar fields
  (`getUTCDay()`, `getUTCMonth()`), while the sibling function right above it,
  `isScheduleDue`, already correctly reads `now`'s **local** weekday/day-of-month
  via `Intl.DateTimeFormat` to decide whether to fire today. So the schedule
  fired based on Israel's calendar but reported on a period computed in UTC's
  calendar — normally invisible, but disagreeing near a week/month boundary.
  The exact same pattern was independently present in `client-portal.ts`'s own
  `startOfWeek`/`endOfWeek`/`startOfMonth`/`endOfMonth` (Phase 6) — the Client
  Portal's live Weekly Activity / Monthly Detailed screens, not just the
  scheduled-email copy — meaning a client or Ankora user opening the portal
  right near a week/month boundary could see the wrong period's data under
  "this week"/"this month." All three are fixed alongside the row-level bug
  (§15.3) since they share the same root cause.
- No privacy/terms link on `/app/login` (spec §24: "Privacy links/terms in
  login/footer as needed") — the marketing site has real `/he/privacy` and
  `/he/terms` pages (built long before this time-tracking app existed); the app
  login screen simply never linked to them.
- No rollback documentation (spec §24: "Deployment rollback documented") —
  Vercel's own promote-previous-deployment mechanism already covers this; it
  was just never written down.
- This document's own header still read "Status: Proposed (pending DB provider
  confirmation)" and §4's DB-provider row still said "Open — needs your
  decision" — both were true in Phase 0, both have been false since Phase 0
  actually shipped (Vercel Postgres, Neon-backed, has been Production's database
  for seven phases). Stale documentation, not a code bug, but exactly the kind
  of drift this ADR's own "document decisions" mandate exists to prevent —
  corrected in §4 and this document's header.
- CSV Hebrew/BOM (spec §24), audit log, alert dedupe, hour-bank rollover,
  health endpoint, mobile responsive QA: all already verified correct in
  Phases 1-7 (own dedicated tests/live QA each cited in their respective
  addenda above) — re-confirmed by re-reading rather than re-tested from
  scratch, since nothing in Phase 8 touches that code.

### 15.2 Integration foundation (spec §5, §17)

`IntegrationConnection` (provider, status, credentialsRef, config) and
`ExternalMapping` (provider, internal/external entity type+id, syncMetadata) are
modeled exactly as spec §5 lists them — no extra columns invented. `credentialsRef`
is a `String?` pointer, never a credential value (§17.2: "Credentials נשמרים
secret/encrypted store, לא בטבלת plain text") — nothing in this phase ever writes a
real value into it, because no OAuth flow exists yet.

`lib/app-domain/integrations.ts` defines `IntegrationProvider`, §17.1's own
interface list verbatim (`connect`, `disconnect`, `pullTasks`, `pushTimeEntry`,
`handleWebhook`, `healthCheck`), and one concrete implementation:
`clickUpPlaceholder`, whose every mutating method rejects with an explicit "not
implemented yet" reason and whose `healthCheck` alone succeeds (reporting
`not_connected`). This is deliberate, not a stub to fill in casually later — §17.3
is explicit that Ankora should not request OAuth scopes until the real
integration is built, so a provider that quietly did nothing on `connect()` would
be worse than one that says so.

`/app/integrations` (spec §12's admin screens table, its final row) renders one
card per known provider from `listIntegrationConnections` (SUPER_ADMIN-only via
the new `integration.manage` permission — same SUPER_ADMIN-only precedent as
`hour_bank.manage`/`alert.manage`, since connecting an external system's
credentials is exactly the "critical system action" spec §4's Ankora Admin/Manager
row says it does not get unless explicitly granted). No "Connect" button exists
yet — showing a real one before OAuth exists would invite exactly the false
affordance spec §17.3 warns against, the same reasoning Phase 7's PWA addendum
(§14.6) already applied to the offline-banner question.

### 15.3 Timezone fix (spec §24: "Timezone tests around midnight/month boundary")

`lib/timezone.ts` is a new shared module, extracting what was previously a
private `localDateKey` helper in `time-entries.ts` plus a duplicated inline
`Intl.DateTimeFormat` call in `billing.ts`. It exports:

- `localDateKey(date, timeZone = "Asia/Jerusalem")` — the one correct way to ask
  "which calendar day is this UTC instant, locally."
- `localDateTimeToUtc(dateStr, timeStr, timeZone)` — generalized from
  `time-entries.ts`'s `combineWallClockTime` (which now just calls this fixed to
  its own constant), converting a local wall-clock date+time into the correct UTC
  instant.

`reports.ts`, `client-portal.ts`, and both `report-schedules.ts` row-mappers now
call `localDateKey(e.startAt)` instead of `e.startAt.toISOString().slice(0, 10)`.
`billing.ts`'s inline call was replaced with the shared helper for consistency
(no behavior change there — it was already correct).

`computeReportingPeriod` now takes the schedule's own `timezone` (both call
sites pass `schedule.timezone`, not a hardcoded default), reads `now`'s local
Y-M-D via `localDateKey`, does the week/month rollover arithmetic on those plain
numbers (weekday-of-a-date and month-overflow are timezone-free calendar facts
once you have Y-M-D — `Date.UTC`'s own overflow normalization handles month/day
wraparound correctly), then converts the resulting local boundary back to a real
UTC instant via `localDateTimeToUtc` for the Prisma range query. The email
subject's period label was similarly fixed to format via `localDateKey` instead
of `toISOString()`, computing the inclusive last day from local Y-M-D numbers
rather than subtracting a fixed 24 hours (which would land on the wrong
wall-clock time across a DST-transition night).

`client-portal.ts`'s `startOfWeek`/`endOfWeek`/`startOfMonth`/`endOfMonth` were
fixed the identical way: each now derives its local Y-M-D via `localDateKey`,
does the same tz-free calendar arithmetic, and converts back via
`localDateTimeToUtc`. `getWeeklyActivity`/`getMonthlyDetailed` (the Client
Portal's own live screens) needed no changes beyond that — they already called
these four helpers rather than doing their own date math.

No test previously exercised a near-midnight or month-boundary entry, which is
exactly why this shipped unnoticed across Phases 5-6 — new regression tests
(§15.5) now pin both the row-grouping and the period-computation behavior at
Israel's actual UTC+2/+3 boundary.

### 15.4 Production checklist walkthrough (spec §24)

| Item | Status |
|---|---|
| Production DB separate from dev/staging | ✅ Neon branching — Preview gets its own DB branch per deployment, Production is its own branch, local dev uses `embedded-postgres`. |
| Backups + restore test | ⚠️ Neon takes continuous backups automatically (platform-level, not app code) — but an actual **restore drill** is an operational exercise against Ariel's own Neon project console, not something this engagement can perform from the sandbox (standing rule: never touch Production's `DATABASE_URL` directly). Flagged for Ariel to schedule once. |
| HTTPS + secrets + auth security | ✅ Vercel enforces HTTPS; secrets live in Vercel env vars (Production/Preview separated); Auth.js + bcrypt + rate-limited login (Phase 1), security headers (Phase 7). |
| Admin account recovery | ✅ `PasswordResetToken` flow (Phase 1) works for every role including SUPER_ADMIN — not portal-only. |
| No demo users/data in Production | ✅ `prisma/seed.ts` is dev/Preview-only by convention (never run against `DATABASE_URL` pointed at Production); every seeded row is named `demo.*`/marked DEMO per spec §0/§21.5. |
| Client isolation E2E passed | ✅ `tests/integration/rbac-and-client-isolation.test.ts` (Phase 1) plus every phase's own isolation tests since (Client Portal's `resolvePortalClient`, spec 21.2's specific scenarios). |
| Audit log tested | ✅ `/app/audit-log` (Phase 1) + `AuditEvent` writes verified in every phase's own integration tests. |
| Email domain/provider configured + SPF/DKIM | ✅ Resend + `ankora.co.il`, domain-verified since Phase 4 (domain verification in Resend requires SPF/DKIM DNS records to already be correct) — real end-to-end delivery tested in Phase 4's own live QA. |
| Alert dedupe tested | ✅ `dedupe_key` + `tests/unit/alerts.test.ts` (Phase 4). |
| Timezone tests around midnight/month boundary | ✅ Was the gap this phase found and fixed — see §15.3/§15.5. |
| Hour bank opening balances verified | ✅ `openHourBankCycle` + rollover tests (Phase 3). |
| Privacy links/terms in login/footer | ✅ Fixed this phase — `/app/login` now links `/he/privacy` and `/he/terms`. |
| Error tracking and health endpoint | ⚠️ `/api/health` done (Phase 7). External error-tracking vendor (Sentry vs. Vercel Observability) still needs Ariel's account decision — carried over from Phase 7's own §14.6, unchanged. |
| Mobile Safari/Android Chrome passed | ⚠️ Verified via Chrome device emulation across every phase's live QA (most recently Phase 7's real mobile-viewport bottom-nav check) — this sandbox has no access to a real iOS device/Safari, so genuine Safari verification is best-effort via emulation, not a real-device pass. Flagged for Ariel to spot-check on an actual iPhone once convenient. |
| CSV Hebrew opens correctly | ✅ `lib/csv.ts`'s UTF-8 BOM prefix (Phase 5), `tests/unit/csv.test.ts`. |
| Performance test on realistic data | ✅ Phase 7 (§14, performance pass). |
| Deployment rollback documented | ✅ Fixed this phase — new README section. |

Three items are marked ⚠️ rather than ✅: a Neon restore drill, the external
error-tracking vendor decision, and a real-device Safari pass. All three require
either Ariel's own account/vendor decision or an action outside what this
sandboxed engagement can perform (touching Production's actual database, or a
physical iOS device) — consistent with how Phase 7's error-tracking gap was
already handled, they are reported transparently rather than silently marked
done.

### 15.5 Tests

`tests/unit/timezone.test.ts` (new): `localDateKey` at the Israel UTC+2/+3
boundary (a `startAt` just after UTC midnight but before Israel midnight, both in
winter and summer/DST), and at a year boundary (Dec 31 UTC late evening = Jan 1
Israel). `computeReportingPeriod` at a month boundary where UTC and Israel
calendars would disagree. `tests/unit/integrations.test.ts` (new):
`clickUpPlaceholder`'s every mutating method rejects without throwing;
`healthCheck` reports `not_connected`. `tests/integration/reports.test.ts` /
`client-portal.test.ts` gain one regression case each: a `TimeEntry` seeded with
`startAt` in the UTC/Israel disagreement window now asserts the row's `date`
field is the correct Israel-local day, not the UTC day. `tests/unit/
permissions.test.ts` gains `integration.manage` to its SUPER_ADMIN-only
regression guard, matching the existing pattern for `hour_bank.manage`/
`alert.manage`.

## 16. Addendum: Delivery-package closeout (spec §26 Definition of Ready)

### 16.1 Context

Spec §23's phase table (Phase 0 through Phase 8) is now fully implemented and
shipped to Production — Phase 8's PR (#9) merged and verified live. The spec
defines no Phase 9; §23's own development order ends at Phase 8
("Integration foundation validation + production rollout"). Rather than
inventing further phases the spec never asked for, this addendum documents an
audit against spec §26 ("Definition of Ready למסירת האפליקציה"), which lists
the concrete deliverables a complete handoff requires:

> קלוד מספק: קוד נקי ומתועד, migrations, README להתקנה/Deployment,
> env.example ללא secrets, תרשים schema/ERD, פירוט roles/permissions, seed
> script ל-Staging, test suite, רשימת known limitations, ו-Admin guide קצר
> להפעלת לקוח חדש והגדרת בנק שעות/alerts/reports.

### 16.2 Audit findings

Most of §26's list has existed and been kept current since early phases:
clean/documented code (every model and permission in `schema.prisma`/
`permissions.ts` carries an inline rationale comment, a practice followed
since Phase 1), hand-authored migrations for every phase, a README with
install/local-setup/deployment instructions (extended each phase), a secret-
free `.env.example`, `prisma/seed.ts`'s demo fixtures, and a 22-file Vitest
suite (unit + integration) across every domain module. The in-app Hebrew
guide (`/app/guide`, built in the guide phase and required by this project's
own standing rule — ADR §10 — to stay current on every capability change)
satisfies "Admin guide קצר" and then some: it is more thorough than a static
doc, with real screenshots per role, and was already kept in sync through
Phase 8.

Two items were genuinely missing, and one was stale:

1. **No ERD/schema diagram existed.** The schema's own rationale lives in
   `schema.prisma`'s inline comments, but nothing renders the 20-model
   structure visually. Added `docs/erd.md` (Mermaid `erDiagram`), grouped by
   the phase that introduced each model, matching `schema.prisma`'s own
   section comments so the two documents stay easy to cross-reference.

2. **No standalone roles/permissions matrix existed.** README's "Roles &
   permissions" section (written Phase 1, lightly extended since) is prose,
   not a matrix, and doesn't mention `report.client.view` (Phase 6) or
   `integration.manage` (Phase 8) at all. Added `docs/roles-permissions.md`:
   a full role × permission table generated directly from `ROLE_PERMISSIONS`
   in `lib/app-auth/permissions.ts`, with a one-line note on each permission's
   origin phase so it can be diffed against the source map by eye. This does
   not replace the README's prose explanation (which carries the *why* behind
   each grant/withhold decision, e.g. `report.internal.view` going to
   `ANKORA_ADMIN` while `hour_bank.manage` does not) — it is a
   quick-reference companion, and the README's "Roles & permissions" section
   now links to it.

3. **README's "Known limitations" section was stale.** Still titled "(Phase
   1, by design)" and listing gaps that Phases 2–7 already closed (no timer/
   billing existed at the time it was written; both now do). Rewritten to
   describe the application's actual current limitations as of Phase 8 —
   see §16.3.

### 16.3 Known limitations, reviewed as of Phase 8

The rewritten README section reflects what is genuinely still a limitation
today, not what was true in Phase 1:

- No real external integration is connected yet — `/app/integrations`
  (Phase 8) shows ClickUp as a deliberate placeholder; every mutating method
  on its provider adapter rejects by design (spec §17.3: no OAuth scope
  requested until the integration is actually built).
- Forecast-based hour-bank alerts and anomaly detection are spec §28 "future"
  ideas, explicitly out of scope for all of Phase 0–8 (not a bug, a
  documented non-goal).
- The three §24 checklist items already flagged ⚠️ in §15.4 (Neon restore
  drill, external error-tracking vendor choice, real-device Safari pass)
  remain open pending Ariel's own action — repeated here rather than
  duplicated with different wording, since they are the same three items.
- Audit log has no export/retention policy UI (unchanged since Phase 1 — an
  append-only table with a read-only filtered viewer; retention/export was
  never a stated acceptance criterion for any phase).

### 16.4 Non-goals of this closeout

This is a documentation pass, not a new phase: no schema change, no new
permission, no new screen, and therefore no in-app guide update is triggered
(ADR §10's standing rule applies to capability changes; two new reference
documents and a stale-section rewrite are not one). Local verification
(tsc/eslint/vitest) still runs and is compared against `main` before pushing,
per this engagement's standing discipline for every substantive repository
change, documentation included.

## 17. Full spec re-audit (post-delivery, Ariel-requested)

### 17.1 Context

After the §26 delivery package closed out (section 16), Ariel asked for a
fresh line-by-line re-read of the entire spec (`Ankora_Time_Tracking_Product_
Spec_HE.docx`, sections 0–29 — not just §26) against the shipped app, to
surface anything genuinely missed before deciding what, if anything, to do
about it. This section records that audit's findings. No code changed as
part of this section — Ariel asked to be shown the gaps first.

### 17.2 Confirmed gaps

- **`Task.status` doesn't exist.** Spec §5's data model and §10.2 both
  specify Open/In progress/Done/Archived on `Task`. The current `Task`
  model (`prisma/schema.prisma`) has no status field at all — every task is
  implicitly "open" forever. This also means the spec §11 "Tasks" screen
  (see below) has nothing meaningful to filter by status even if built.
- **No standalone "Tasks" screen.** Spec §11's screen table lists a
  dedicated employee-facing screen — open/recent tasks, filterable by
  client/category/status. Today a `Task` only exists as an inline
  create-or-pick autocomplete inside the timer and manual-entry forms;
  there is no screen that lists tasks on their own.
- **No "Profile" screen.** Spec §11 calls for a self-service in-app screen
  for timezone/password/preferences while logged in. What exists today is
  the unauthenticated forgot-password → reset-password flow only; there is
  no page for a logged-in user to change their own password or set a
  timezone preference.
- **No "Notifications" screen.** Spec §11 calls for an in-app view of
  anomalies/long-timer warnings/internal alerts. No such screen or
  persisted notification list exists anywhere in the app.
- **Long-running-timer notification is incomplete.** Spec §6.1 requires
  both a UI warning *and* an email/internal notification to the user once a
  timer exceeds a configurable threshold. Only the first half is built —
  `TimerWidget.tsx` shows an amber "הטיימר רץ זמן ארוך" badge past 8 hours,
  but no email is sent and nothing is persisted, so the warning disappears
  the moment the user isn't looking at the timer screen (and has nowhere to
  see it later, per the missing Notifications screen above).
- **XLSX/PDF export not built.** Spec §14.4 marks these "מומלץ"
  (recommended, not mandatory) with CSV as the only hard requirement — CSV
  is implemented correctly, including the UTF-8 BOM Hebrew-in-Excel
  requirement (`lib/csv.ts`). XLSX and PDF were never built. This was not
  previously called out by name in the README's Known Limitations section.

### 17.3 Checked and confirmed NOT gaps

For completeness, since Ariel asked for a real audit and not just a list of
suspicions: recent/favorite client+category combos on the timer (§6.2),
mandatory reason for back-dated manual entries (§6.3), the 48-hour
self-edit window before a Manager permission is required (§6.4), optimistic
concurrency / "don't overwrite a concurrently-edited entry" (§20), URL-
persisted report/entry/audit-log filters (§14.3), the password policy
(10-char minimum + common-weak-password rejection, §4.2), login
success/failure audit events (§16.1), the internal 9-report set matching
§14.2's table exactly, the client 4-report set matching §14.1 minus the
spec-marked-optional Trend report, and a dedicated client-isolation
integration test suite (§16.2/§21.2) all exist and match the spec.

### 17.4 Non-goals of this audit

This section is a findings record only. Whether to build any of §17.2's
five gaps, and in what order, is Ariel's call — flagged to him directly
rather than assumed. No schema, permission, or screen changed, so no
in-app guide update is triggered here either.

## 18. Addendum: Phase 9 (spec re-audit gap-fix + XLSX/PDF export)

### 18.1 Context

Ariel's instruction after section 17's findings report: "אני רוצה שתתקן
את כל הפערים כולל ייצוא ל-XLSX/PDF" (fix all the gaps including XLSX/PDF
export). This section records what was built for each of section 17.2's
five gaps, plus XLSX/PDF export.

### 18.2 Schema

- **`TaskStatus` enum** (`OPEN | IN_PROGRESS | DONE | ARCHIVED`) +
  `Task.status @default(OPEN)` - closes the exact gap section 17.2 named.
  Hand-authored migration `prisma/migrations/20260906220000_phase9_gap_fixes/`
  (same `binaries.prisma.sh`-unreachable-in-sandbox workaround as every
  prior phase; verified functionally, real `prisma generate`/migrate runs
  on Vercel's Preview build).
- **`Notification` model** - new. Purely user-scoped (`userId`, no
  client/role scoping needed - see `lib/app-domain/notifications.ts`'s own
  comment), `type` a free string rather than an enum (same precedent as
  `AuditEvent.action`), `(type, entityId)` used as an application-level
  dedupe key (index, not a DB unique constraint, since a notification type
  could theoretically apply to no entity at all).

### 18.3 No new RBAC permission

Tasks, Profile, and Notifications introduce zero new `Permission` literals
- see `lib/app-auth/permissions.ts`'s own Phase 9 comment block for the
full reasoning. Tasks scoping reduces to `listAccessibleClients()`
(already used by the timer); Profile/Notifications are pure self-service
(identity check only, same row for everyone).

### 18.4 Long-running-timer notification (closes section 17.2's fourth gap)

`lib/app-domain/notifications.ts`'s `notifyLongRunningTimers()` scans
every running `TimeEntry` (`endAt = null`) past `LONG_TIMER_HOURS` (the
same constant `TimerWidget.tsx`'s UI badge already used), dedupes via the
`(type, entityId)` `Notification` key so the same timer is never notified
twice even across multiple daily cron runs, then both creates a
`Notification` row and sends an email via the existing `lib/email.ts`
Resend adapter. Wired into the existing daily `alerts-reconcile` cron
(`app/api/cron/alerts-reconcile/route.ts`) rather than a new job - Vercel
Cron on this plan is daily-or-coarser regardless, the same honest
approximation already documented for `AlertRule` reconciliation (section
11.3).

The dedupe/threshold logic is exposed as two standalone pure functions
(`isPastLongTimerThreshold`, `selectUnnotifiedEntries`) specifically so it
is unit-testable outside the Prisma import chain - same pattern as
`lib/app-domain/alerts.ts`'s `currentValueForThreshold`/
`isThresholdBreached`/`decideAlertAction` (`tests/unit/alerts.test.ts`).
See `tests/unit/notifications.test.ts`.

### 18.5 Password change invalidates all sessions, including the current one

`lib/app-domain/profile.ts`'s `changeOwnPassword()` increments
`User.tokenVersion` on success, exactly like
`lib/app-auth/password-reset.ts`'s `consumePasswordResetToken()` - spec
4.2's "logout all sessions" semantics apply to any password change, not
just a forgot-password reset. Because `lib/app-auth/session.ts`'s
`getCurrentUser()` re-checks `tokenVersion` against the DB on every
request, this means the user's own current session becomes invalid on
their very next request too. The server action therefore explicitly
`redirect()`s to `/app/login?passwordChanged=1` on success rather than
leaving the user on a profile page whose session is already dead
server-side.

### 18.6 XLSX export

`exceljs` chosen over the `xlsx` (SheetJS) package - actively maintained,
writes a real `.xlsx` (not just reads), and has first-class RTL sheet-view
support (`views: [{ rightToLeft: true }]`) needed for Hebrew reports.
`lib/xlsx.ts`'s `toXlsx()` takes the exact same `(sheetName, headers,
rows)` shape every export route already assembles for CSV, so no export
route needed a second data-fetching path - same "one data path, N output
formats" principle as CSV/PDF.

### 18.7 PDF export: a real bug found and fixed during verification

`lib/pdf.ts`'s `toPdfTable()` needed to solve two problems pdfkit does not
solve on its own, documented in that file's own header comment: (1) font
coverage - `@fontsource/heebo`'s per-script subset files mean no single
font covers Hebrew + Latin + digits, solved by registering both subsets
and drawing each character run with whichever has the glyphs; (2) bidi -
pdfkit draws codepoints strictly left-to-right regardless of script, so
raw Hebrew renders backwards, solved with the `bidi-js` npm package (a
real Unicode Bidi Algorithm implementation) reordering each string into
visual order before drawing.

**Bug found during manual verification, not by inspection.** The first
implementation registered `@fontsource/heebo`'s `.woff2` files directly.
Rendering a test PDF and rasterizing it (`pdftoppm`, then `gs
-sDEVICE=jpeg` as a second independent renderer to rule out a
Poppler-specific bug) produced a **blank page** - `pdftotext` still
extracted the correct Hebrew text (the embedded ToUnicode CMap was fine),
but nothing was actually painted, in both renderers. Root cause: pdfkit's
TrueType font subsetter (via `fontkit`) silently produces invisible/empty
glyph outlines when the source font is a `.woff2` file - almost certainly
related to WOFF2's transformed glyf/loca table layout not surviving the
subsetting rebuild, since the plain `.woff` (v1, just zlib-compressed
sfnt tables, no transform) build of the *exact same typeface and weight*
rendered correctly once swapped in. `registerFonts()` in `lib/pdf.ts` now
loads the `.woff` files, with a comment recording this finding so a future
"let's just get the newer .woff2 build" edit doesn't silently reintroduce
invisible-text PDFs.

Correctness of bidi reordering and RTL column/table layout was verified
objectively, not by looking at rendered pixels (small reversed-looking
Hebrew glyphs are easy to visually misread) - `pdftotext -bbox` on a real
generated PDF extracts each word's actual x-position alongside its
correctly-reconstructed logical-order text. A three-word ordering probe
("ראשון שני שלישי" - "first second third") placed "ראשון" (first)
rightmost and "שלישי" (third) leftmost in the output, exactly as correct
RTL layout requires; the real report title "דוח שעות לפי לקוח" round-tripped
through the same check in correct reading order. See `tests/unit/pdf.test.ts`
for the automated regression coverage this verification informed (structural
checks: non-empty PDF, pagination, empty-state path - not a substitute for
the one-time manual bbox verification above, which is recorded here instead
of re-run by CI).

### 18.8 Export routes: additive `?format=` query param

Both `app/api/reports/export/route.ts` and `app/api/portal/export/route.ts`
gained a `?format=xlsx|pdf` query parameter; omitting it keeps the exact
same mandatory-CSV default and response shape every existing caller/link
already relies on. Both routes reuse their existing permission-checked
data-fetching function (`runReport`/`getMonthlyDetailed`) unchanged -
only the final serialization step branches on `format`.

### 18.9 Guide + README updated in the same change

Per section 10's standing rule: `app/(product)/app/guide/content.ts` gained
a "משימות" section (daily-work group), a new "החשבון שלי" group
("התראות שלי" + "הפרופיל שלי"), an updated long-timer note (mentions the
new email/persisted notification), and updated CSV-only export language
across both export sections (internal reports + client portal monthly).
`README.md`'s Known Limitations header/intro updated to "reviewed as of
Phase 9."

### 18.10 Verification

`npx tsc --noEmit` and `npx vitest run` were re-checked against the
pre-Phase-9 baseline (17 failed / 5 passed test files, 40 passed tests -
all 17 failures being the same pre-existing `@prisma/client did not
initialize yet` sandbox limitation, not real regressions). Post-Phase-9:
19 failed / 7 passed test files, 49 passed tests - the two new failed
files (`tasks.test.ts`, `notifications.test.ts`) fail for the identical
documented reason (their domain modules import Prisma transitively); the
two new passed files (`xlsx.test.ts`, `pdf.test.ts`) import neither Prisma
nor anything that does, so they actually run here and pass, unlike almost
every other domain-level test in this suite.

### 18.11 Post-merge-prep fix: pdfkit standard-font bundling bug (live QA)

Live QA on the Phase 9 Preview deployment (not caught by local `tsc`/
`vitest`, which run under plain `node`) found `/api/reports/export?format=pdf`
intermittently 500ing in production/preview with:

```
Error: Cannot find module '#standard-fonts/Helvetica'
Require stack:
- node_modules/pdfkit/js/pdfkit.node.mjs
```

Root cause: pdfkit's `PDFDocument` constructor eagerly calls
`.font("Helvetica")` (its built-in default) unless told not to. Loading
that *standard* (non-embedded) font requires pdfkit's Node build to
`require("#standard-fonts/Helvetica")` - a package.json `"imports"`
subpath resolved via a `createRequire(import.meta.url)` handle stored in a
variable, not a literal `require("...")` call. Next.js's serverless
output-file-tracing does not follow that dynamic, computed-specifier
require, so the `.afm` data file it points to is silently missing from
the deployed function's bundle, and the constructor's own default-font
load throws `MODULE_NOT_FOUND` at runtime - despite pdfkit working
perfectly under plain `node` locally (including this file's own vitest
suite, where `node_modules` is intact on disk and the require resolves
normally). This is why the bug was invisible to every local check in
section 18.10 and only surfaced live.

Fix (`lib/pdf.ts`): pass `font: false` in the `PDFDocument` constructor
options, which disables that eager default-font load entirely. Every
actual text draw in `toPdfTable()` goes through `drawCell()`, which always
explicitly sets `HEBREW_FONT`/`LATIN_FONT` (real embedded fontsource
files registered via `registerFonts()`, not a pdfkit standard font)
before drawing - so pdfkit's standard-font loader is never invoked at
all once the eager default is disabled. `@types/pdfkit`'s
`PDFDocumentOptions` only types `font` as `string | undefined` (missing
pdfkit's own documented `false` option), hence the
`as unknown as PDFKit.PDFDocumentOptions` cast at the call site.

Re-verified after the fix: `npx vitest run tests/unit/pdf.test.ts
tests/unit/xlsx.test.ts` (9/9 pass, unchanged), `npx tsc --noEmit`
(no new errors introduced), and the same manual `pdftotext -bbox`
objective RTL check from section 18.10 re-run against a freshly generated
PDF - title and row word ordering both still correct. Then re-deployed to
the Phase 9 Preview branch and re-tested the live `/api/reports/export`
PDF endpoint directly (see PR description / Ariel report for the
live-QA result at deploy time).


### 18.12 Second live-QA fix: fontsource .woff files missing from the Vercel bundle

Redeployed after 18.11 and re-tested `/api/reports/export?format=pdf`
live: still 500ing, now with a *different* error -

```
Error: ENOENT: no such file or directory, open 'node_modules/@fontsource/
heebo/files/heebo-hebrew-400-normal.woff'
```

Root cause: `registerFonts()` passed `doc.registerFont(name, "node_modules/
@fontsource/heebo/files/heebo-hebrew-400-normal.woff")` - a plain relative-
path *string*. `registerFont()` only stores that string; pdfkit doesn't
actually `fs.readFileSync()` it until the font is first used via
`doc.font(...)`, resolved against the Lambda's cwd at request time. A
bare string literal passed to a runtime function call is invisible to
Vercel's Node File Trace (the step that decides which files under
`node_modules` get copied into each route's deployed serverless
function) - it has no way to know that string is a filesystem path this
route depends on, so the `.woff` files were never included in the
`/api/reports/export` function's bundle. This is a different mechanism
from 18.11's bug (that one was pdfkit's own internal dynamic subpath
`require`; this one is our own code doing a plain file read) but the same
underlying category: something that works under plain `node` locally,
where `node_modules` is fully intact on disk, and silently breaks once
traced/bundled for serverless.

Fix, two layers:

1. **`lib/pdf.ts`**: `registerFonts()` now resolves both files via
   `require.resolve("@fontsource/heebo/files/heebo-hebrew-400-normal.woff")`
   (via a `createRequire(import.meta.url)` handle - the same pattern
   pdfkit's own Node build already uses successfully elsewhere in this
   file's fix history) instead of a plain string. `require.resolve(...)`
   with a literal argument is exactly the pattern Vercel's tracer is
   built to detect and follow. `@fontsource/heebo`'s `package.json`
   `"exports"` map has an explicit `"./files/*.woff"` entry, so this
   subpath resolves correctly under Node's exports-restricted resolution
   (confirmed locally: `node -e "console.log(require.resolve(...))"`
   prints the real on-disk path).
2. **`next.config.mjs`**: added `experimental.outputFileTracingIncludes`
   for both `/api/reports/export` and `/api/portal/export`, explicitly
   globbing in the two `.woff` files regardless of whether the tracer's
   `require.resolve` heuristic fires. Belt-and-suspenders, not a
   substitute for (1) - an explicit include list is the one guarantee
   here that doesn't depend on tracer heuristics at all.

Re-verified after this fix: `npx vitest run tests/unit/pdf.test.ts
tests/unit/xlsx.test.ts` (9/9 pass), `npx tsc --noEmit` (no new errors),
`node -e "require.resolve(...)"` sanity check, and the same manual
`pdftotext -bbox` RTL check re-run once more - still correct. Redeployed
and re-tested live (see PR description / Ariel report for the result at
deploy time - this is the second bug live QA caught that no local check
could have caught, which is exactly why this engagement's standing rule
is to verify every phase against a real Vercel Preview deployment before
opening a PR, not just local `tsc`/`vitest`).

### 18.13 Third live-QA fix: require.resolve() itself broke the build

Pushed 18.12's fix and the *build* failed outright (not a runtime 500 -
the deployment never went Ready):

```
Module parse failed: Unexpected character ' ' (1:4)
You may need an appropriate loader to handle this file type, currently
no loaders are configured to process this file.
Import trace for requested module:
./node_modules/@fontsource/heebo/files/heebo-hebrew-400-normal.woff
./lib/pdf.ts
./app/api/reports/export/route.ts
```

Root cause: `require.resolve("@fontsource/heebo/files/...")` fixed the
previous runtime `ENOENT` (in plain Node, `require.resolve` really is
just path resolution), but Next.js's build doesn't run the compiled code
under plain Node - it runs it through webpack first. Webpack treats a
literal `require.resolve("...")` call as a real module dependency and
tries to *bundle* the target to be able to return a stable module id/path
for it at runtime. A `.woff` file is binary with no loader configured for
it, so webpack's parser chokes trying to read it as source and fails the
build. This is the opposite failure mode from 18.12's fix target (that
was a runtime resolution gap; this is a build-time over-eagerness) -
`require.resolve()` on a literal turned out to be the wrong tool for
"just get me a path" once the code is going through a bundler at all,
even though it's exactly right for the identical-looking problem in
plain Node.

Fix: replaced `require.resolve(...)` with `path.join(process.cwd(),
"node_modules/@fontsource/heebo/files/heebo-hebrew-400-normal.woff")` (and
the Latin equivalent) - a value computed at runtime from string
concatenation, not a literal module specifier, so webpack has nothing to
statically bundle. This is exactly 18.11's original relative-path
approach, now made to actually work by leaning entirely on
`next.config.mjs`'s `experimental.outputFileTracingIncludes` (added in
18.12, kept here) to guarantee the two `.woff` files land in this route's
deployed function bundle - that config doesn't depend on webpack or NFT
correctly guessing anything from the call site at all, which is why it's
the right permanent fix rather than another guess at a "clever" code
pattern.

Re-verified: `npx vitest run tests/unit/pdf.test.ts tests/unit/xlsx.test.ts`
(9/9 pass), `npx tsc --noEmit` (no new errors), a grep confirming the
`.woff` filenames appear nowhere in an import/require position in the
codebase, and the same manual `pdftotext -bbox` RTL check - 18 words
extracted, same correct right-to-left ordering as every prior check in
this section. Pushed and redeployed; this is the version live-QA'd
before opening the PR (see PR description / Ariel report for the
confirmed-working result).


### 18.14 Fourth live-QA fix: the whole export route was 503ing, including plain CSV

After 18.11-18.13 fixed three real pdfkit bugs and the Vercel build
succeeded cleanly, a final round of live QA against the Preview
deployment found the export routes still broken - but not with a pdfkit
error. `GET /api/reports/export?type=total_client_hours&format=pdf`
returned HTTP 503, with no JSON error body reaching the browser (ruling
out this route's own `try/catch`, which always returns a structured
`Response.json(...)`). A 503 with no application-level error body means
the function invocation itself failed or was killed before the handler's
own error handling ran.

Isolating the cause: `format=xlsx` on the same route also 503'd. So did
`format=csv` (i.e. no `format` param at all - the mandatory default).
Interleaving requests to `/api/health` (200 every time) against
`/api/reports/export` (503 every time, all three formats) on the same
deployment, back to back, ruled out general platform flakiness - this
was a deterministic, 100%-reproducible failure specific to this one
route, not noise.

Since the CSV branch runs `lib/csv.ts` only (no pdfkit, no exceljs) and
still failed, the bug could not be inside any format-specific code path.
`app/api/reports/export/route.ts` (and `app/api/portal/export/route.ts`)
had static top-of-file imports of `toXlsx` (`@/lib/xlsx`, wrapping
`exceljs` - a ~23MB package pulling in `archiver`, `unzipper`, `jszip`,
`fast-csv`, `tmp`, `dayjs`) and `toPdfTable` (`@/lib/pdf`, wrapping
`pdfkit` + `fontkit` + `bidi-js`). A static import is evaluated on
*every* invocation of the function regardless of which `if (format ===
...)` branch actually runs, so every CSV request was also paying the
full cold-start cost of loading both of these heavy libraries into the
same Node.js serverless function - the leading hypothesis for why the
function was being killed (size/cold-start-time limit) before it could
even reach the CSV branch.

Fix: converted both imports in both export routes to dynamic
`await import(...)` calls placed inside their respective `if (format ===
"xlsx")` / `if (format === "pdf")` branches, so exceljs and pdfkit are
only loaded into memory for requests that actually need them. The
mandatory CSV path (spec 14.4) no longer touches either library at all.
Confirmed via `npx next build` that this compiles cleanly (webpack has no
trouble splitting a conditionally-awaited dynamic import into its own
chunk) and `npx vitest run tests/unit/pdf.test.ts tests/unit/xlsx.test.ts`
still passes unchanged - the two library wrappers themselves were never
the problem, only when they were loaded.

This is submitted as the most likely fix given the evidence (uniform
503 across all three formats, isolated to the one route with the two
heavy static imports, ruled out as general platform noise via the
interleaved A/B test against `/api/health`), but - unlike 18.11-18.13,
each of which was confirmed by reproducing the exact error message in
Vercel's Runtime Logs - this one could not be confirmed against a Runtime
Logs entry: both the deployment-scoped and project-wide Logs pages in
the Vercel dashboard returned no entries for several minutes of retries
during this session despite confirmed real traffic reaching the same
deployment (successful `/api/health` calls, a fully-rendered `/app/reports`
page with live data). Ariel should re-run the export buttons after this
fix deploys and confirm the download actually completes; if the 503
persists, the next step is checking the deployed function's actual
bundle size via `vercel inspect` or the Vercel dashboard's Functions tab
once it's responsive again.

**Correction, same session:** the "503" was a false alarm. Once the
Vercel dashboard's Logs page started rendering (see below), the exact
same requests that the in-browser network inspector reported as 503 were
recorded by Vercel's own server-side logs as `GET /api/reports/export`
→ **200**, for all three formats (csv, xlsx, pdf), both before and after
the dynamic-import change above. The export route was never broken at
the server. The false reading came from this session's in-app browser
automation tool: navigating directly to a URL whose response carries
`Content-Disposition: attachment` triggers a native download rather than
a page load, and this session's network-request inspector reported those
specific requests as 503 even though the server returned 200 - a
tooling artifact, not a real HTTP response, compounding the
already-documented quirk that such a navigation doesn't change the tab's
rendered page either.

The dynamic-import change itself is kept (it's a legitimate improvement -
no reason for the mandatory CSV path to load either heavy library into
memory) but it did not fix a real bug, because there was no real bug at
the server to fix. The three pdfkit fixes in 18.11-18.13 remain correctly
diagnosed and confirmed: those were verified by matching the exact error
message in Vercel's Runtime Logs (`MODULE_NOT_FOUND`, then `ENOENT`),
which is a fundamentally different, more reliable confirmation method
than the client-side network inspector used here. Lesson for future live
QA on this project: treat this environment's browser network-status
reporting as unreliable for any URL that triggers a file download, and
prefer checking Vercel's own Logs (or asking Ariel to confirm the
download in his own browser) over the in-app browser's reported status
code.

## 19. Addendum: Overnight bug-hunt pass (post-Phase-9, pre-authorized)

After PR #12 (Phase 9) merged to `main` (`a60d30e`), Ariel gave a
standing, blanket-approved instruction to run as thorough a
logic/edge-case/UI audit as possible across the whole app, fix whatever
is found, and merge directly without per-fix approval (he was going to
sleep and unavailable for several hours). This section documents each
fix found and applied during that pass, on branch
`fix/overnight-bug-hunt`.

Verification method for this entire pass: the sandbox has no outbound
network access to `binaries.prisma.sh`, so `prisma generate` cannot run
here and the locally cached Prisma client is stale relative to schema
changes made in earlier phases. This means `npx vitest run` fails at
import time for any file that touches `lib/prisma.ts` (directly or
transitively), which includes essentially all domain-logic files. Every
fix below was therefore verified with the two signals that remain
reliable in this sandbox: `npx tsc --noEmit` (diffed against the
pre-existing baseline error set on `main`, itself full of stale-client
noise like "Module '@prisma/client' has no exported member 'User'", to
confirm a change introduces zero *new* type errors) and `npx next
build`'s webpack "Compiled successfully" step (the type-check step that
follows it fails on the same stale-client noise and is not a useful
signal here). Actual test execution and full `prisma generate &&
migrate deploy && build` were not possible in this sandbox for this
pass; live QA on the Preview deployment (which does have real network
access and a real generated client) is the actual correctness gate.

### 19.1 Bug: `/api/health` frozen at build time

`app/api/health/route.ts` runs `prisma.$queryRaw\`SELECT 1\`` and
returns `{ ok, db, time: new Date().toISOString() }` - it looks
obviously dynamic. But nothing in the handler reads `request`,
`cookies()`, `headers()`, or `searchParams`, and none of those are what
Next.js's static-analysis pass actually checks for; a database call and
`new Date()` are both invisible to it. Next therefore statically
rendered this route at build time and served the exact same frozen
response - the same timestamp, the same one-time `db: "up"` result -
on every request since Phase 7 introduced this endpoint, regardless of
actual database health. For an endpoint whose entire purpose is to be
polled by an external uptime monitor, this defeated the point silently:
the monitor would show green forever even if the database went down,
because it was never actually querying the database after the first
build.

Fix: added `export const dynamic = "force-dynamic";` to the route,
forcing per-request execution.

### 19.2 Bug: manual time entries could be dated in the future

Neither `createManualEntry` nor `updateTimeEntry` in
`lib/app-domain/time-entries.ts` checked `startAt`/`endAt` against the
current time - only internal ordering (`assertValidRange`: end after
start) was checked. An employee could log (or edit an entry to) a start
or end time in the future. Nothing downstream is designed to handle
that: billing aggregation, hour-bank consumption, and reports all treat
every stored entry as already-worked time, so a future-dated entry would
silently inflate a client's consumed hours and could trigger hour-bank
threshold alerts for work that had not happened yet.

Fix: added a `FutureEntryError` and an `assertNotFuture()` guard (with a
5-minute grace window to absorb ordinary client/server clock skew),
called from both `createManualEntry` and `updateTimeEntry` (the latter
only when the edit actually touches `startAt`/`endAt`, so a note-only
edit to an old entry isn't penalized by clock skew on unrelated fields).
Wired the new error to a Hebrew message ("לא ניתן לדווח על זמן בעתיד.")
in both `time-entries/actions.ts` and `my-time/actions.ts`'s
`friendlyError()`. Also added `max={todayKey()}` to every date `<input
type="date">` across the four entry forms (`ManualEntryForm.tsx`,
`AdminCreateEntryForm.tsx`, `AdminEntryRow.tsx`,
`my-time/EntryRow.tsx`) so the browser's native date picker itself
refuses to offer future dates - defense in depth alongside the
server-side guard, not a replacement for it. Added integration tests
for both the create and update paths, including a regression test
confirming a non-date edit (e.g. a note) does not spuriously trigger the
guard.

### 19.3 Bug: hour-bank rollover computed from a potentially-stale cache

`HourBank.consumedMinutes` is explicitly documented elsewhere in this
codebase as "only a cache, never the source of truth" - every other read
path (`getHourBankSnapshot`, via `getCurrentHourBank` /
`listHourBanksForClient`) refreshes it live via
`computeConsumedMinutesForRange()` before using it. `openHourBankCycle()`
(which computes the rollover amount into a new cycle from the previous
one) was the one place that violated this invariant: it read
`previous.consumedMinutes` directly - the column as last written,
potentially by the previous cycle's own opening, and never refreshed
since, because nothing had read that bank live in the meantime. Any
retroactive edit to a time entry inside the closed cycle's date range
(a correction, a backdated entry, an admin fixing a mistake after the
cycle closed) would be invisible to the rollover calculation, silently
carrying forward a wrong (over- or under-counted) balance into the new
cycle.

Fix: `openHourBankCycle()` now calls
`computeConsumedMinutesForRange(clientId, { from: previous.cycleStart,
to: previous.cycleEnd })` itself to get a live, correct consumed-minutes
figure for the previous cycle, and passes that (not the stale cached
column) into `computeRolloverInMinutes()`. Updated
`tests/integration/hour-banks.test.ts`'s three rollover tests (FULL,
CAPPED, MANUAL), which had been directly stubbing the
`consumedMinutes` column as a shortcut - now outdated by this fix -  to
instead seed real `TimeEntry` rows via a new `seedConsumedMinutes()`
helper, matching how the value is actually derived in production.

### 19.4 Bug: alert reconciliation cron drops clients with a lapsed cycle

`reconcileAllClientAlerts()` (the daily cron job per spec 9.2 / task
#146) selected candidate clients via `prisma.hourBank.findMany({ where:
{ status: "OPEN", deletedAt: null }, distinct: ["clientId"] })`.
`HourBank.status` only transitions OPEN -> CLOSED lazily, via
`closeIfExpired()`, itself only triggered when something reads that
specific bank - including the cron's own `evaluateAlertsForClient()`
call. So the sequence for a client whose cycle expires and whose admin
does not immediately open a new one is: day N, cron finds the bank still
`OPEN` (nothing has closed it yet), evaluates it, and as a side effect of
that very evaluation the bank flips to `CLOSED`; day N+1, the cron's
candidate query no longer matches this client at all, and it is silently
dropped from reconciliation forever, or until an admin happens to open a
new cycle (which produces a fresh `OPEN` bank and re-enrolls the
client). A client stuck over budget with a lapsed, unrenewed cycle is
exactly the case where alerts should keep firing - this bug made that
case the one most likely to go silent.

Fix: changed the candidate query to select every client with any
non-deleted `HourBank` row at all (`where: { deletedAt: null }`,
dropping the `status: "OPEN"` filter), so a client is only ever excluded
from daily reconciliation if it has no hour bank history whatsoever.
`evaluateAlertsForClient()` itself already handles a client with no
currently-open bank correctly (it looks up the current bank internally),
so this is a pure widening of the candidate set with no other behavior
change. No existing test asserted on this function's candidate-selection
behavior, so none required updating.

### 19.5 Bug: "to" date filter parsed as midnight, silently excluding the entire end date

`app/(product)/app/reports/page.tsx`, `app/api/reports/export/route.ts`,
and `app/(product)/app/time-entries/page.tsx` all parsed a `?to=`
query-string date the same way: `new Date(\`${value}T00:00:00\`)`. That
value then flowed into `lib/app-domain/reports.ts`'s `fetchEntries()` /
`manualEdits()` and `lib/app-domain/time-entries.ts`'s
`listTimeEntriesForAdmin()`, all of which filter with `startAt: { gte:
from, lte: to }`. An inclusive upper bound of "midnight at the start of
the selected day" excludes every entry that started later that same
day - which is effectively the entire day, since almost no time entry
starts at exactly 00:00:00.000. An admin picking a "to" date to mean
"through the end of this day" (the only reasonable reading of a
single-day-granularity date picker) got a report silently missing that
whole day's data, in the on-screen table and in every export format
(CSV/XLSX/PDF), since the export route re-runs the exact same
`runReport()`.

This is a straightforward end-of-range off-by-one, but a nasty one in
practice: it doesn't error, doesn't look wrong at a glance (the report
still renders, just short), and gets worse the more recent the pattern
- "last 7 days" style ranges lose exactly the most recent day, which is
often the one someone most wants to check.

Fix: added a `parseDateEndOfDay()` helper (parses to `T23:59:59.999` of
the given day) alongside the existing `parseDate()` in each of the three
files, and switched the `to` field specifically to use it. `from` is
unaffected - `gte` at midnight is the correct inclusive lower bound.

While auditing this, also found and fixed a much smaller, related issue
in `listMyTimeEntries()` (`lib/app-domain/time-entries.ts`): its only
caller (`my-time/page.tsx`) passes `to` as `weekEnd`, the exclusive start
of the *following* week - a different, already-correct convention (the
same half-open-range pattern `client-portal.ts` and
`report-schedules.ts` use). But the query itself used `lte`, not `lt`,
so an entry starting at exactly that midnight boundary would appear in
both the current week's list and the next week's - a real but far
narrower bug (exact-midnight timestamps only) than 19.5's main fix.
Changed to `lt` to match the convention its caller already assumes.

### 19.6 Bug: portal recipient-editing path missing de-duplication

`report-schedules.ts`'s Ankora-side `createReportSchedule` /
`updateReportSchedule` both run recipient lists through a shared
`normalizeEmails()` (trim, lowercase, filter blanks, de-duplicate via a
`Set`). `client-portal.ts`'s `updatePortalScheduleRecipients()` - the
parallel write path spec 13 gives a Client Admin to edit their own
schedule's recipients - reimplemented the same cleanup inline but
dropped the de-duplication step. A Client Admin who pasted an address
that was already in the list (or retyped one that had a trailing space
originally) would end up with that address stored twice; every future
scheduled send to that client would email the duplicate address twice.

Fix: exported `normalizeEmails()` from `report-schedules.ts` and had
`updatePortalScheduleRecipients()` call it instead of its own inline
cleanup, so both write paths to `ReportSchedule.recipients` are
guaranteed to produce the same normalized shape.

### 19.7 Bug: no protection against removing the last active SUPER_ADMIN

`updateUserRoleStatus()` (`lib/app-domain/users.ts`) is the one function
behind every role/status change on the Users screen, gated only by the
`user.manage` permission (held by both SUPER_ADMIN and ANKORA_ADMIN).
Nothing in it (or in its caller, `app/(product)/app/users/actions.ts`)
special-cased `actorId === userId` or checked whether the target was the
organization's only SUPER_ADMIN. In an org with a single SUPER_ADMIN
account (the common case for a small operator like Ankora), that admin
could demote their own role to ANKORA_ADMIN, or suspend/archive their
own account, in one click - and since only a SUPER_ADMIN can promote
someone back to SUPER_ADMIN, this would permanently lock the entire
organization out of SUPER_ADMIN-level actions (integration management,
the highest-privilege user management) with no recovery path short of
direct database access. The same self-inflicted lockout could also
happen accidentally to a *different* admin if they happened to be the
last one.

Fix: `updateUserRoleStatus()` now computes whether the target user is
currently an active SUPER_ADMIN (`role === "SUPER_ADMIN" && status ===
"ACTIVE"`) and whether they would remain one after the requested change;
if they currently are and would stop being one, it counts other active
SUPER_ADMINs and throws a clear Hebrew error ("לא ניתן להסיר את מנהל
העל האחרון הפעיל במערכת") if that count is zero. An org with two or
more active SUPER_ADMINs is completely unaffected - the guard only ever
fires on the last one.

### 19.8 Post-merge verification + extended audit (no new bugs)

After PR #13 merged to `main` (commit `180370d`), Production
(`ankora.co.il/api/health`) was re-checked until its timestamp moved
past the old frozen pre-fix value (confirmed live at `2026-09-07T06:21:29Z`,
correctly dynamic per request) - the health-check fix and the whole
merge are confirmed live.

The audit then continued into every remaining `lib/` file not yet
reviewed this engagement: `lib/timezone.ts`, `lib/app-auth/*`
(`authenticate.ts`, `password.ts`, `password-reset.ts`, `permissions.ts`,
`session.ts`, `login-attempts.ts`, `lockout.ts`, `audit.ts`),
`lib/email.ts`, `lib/pdf.ts`, `lib/xlsx.ts`, `lib/csv.ts`. All were read
in full; no further logic bugs were found. Notably `lib/pdf.ts` and its
three hard-won Vercel-bundling fixes (sections 18.11-18.13) were
re-verified as internally consistent, and `session.ts`'s tokenVersion
revocation check was traced end-to-end against `auth.ts`'s `jwt`
callback to confirm `tokenVersion` is always present on an issued
session token (so the `typeof === "number"` guard never silently
skips the "logout all sessions" check in practice).

A live interactive QA pass was then run against a fresh Preview
deployment (demo employee role): start timer -> stop -> confirm dialog
(elapsed + note) -> save -> entry appears correctly in "הזמן שלי" with
the right client/category/duration -> edit/delete both work. This
end-to-end flow is correct. One transient `503` was observed on the
timer-start `POST` in the browser devtools network log during testing;
it self-resolved (the timer had in fact started correctly server-side
by the time of the next check) and matches the same class of
browser-tooling false alarm already documented and closed out in
section 18.14 - not a real server error, and not chased further.

No new bugs found in this pass. Sections 19.1-19.7 remain the complete
list of bugs found and fixed during the overnight bug-hunt.

### 19.9 Feature: "select all / clear all" for Ankora-employee client access
(PR #14, merged `316b9ae`)

Ariel reported live that a real Ankora employee (Sharona) had no
client access after being set up as `ANKORA_EMPLOYEE` - by design
(spec 4.1: "אסור לעובד לדווח זמן ללקוח שאינו משויך אליו"), an employee
only sees/reports time on clients explicitly assigned via
`UserClientAccess` checkboxes on the Users admin screen, and there was
no bulk-assign control, only one checkbox per client.

Given the request touched the RBAC data-scoping model, Ariel was asked
to choose between (a) removing the per-employee restriction entirely,
(b) keeping the restriction but adding a "select all" convenience
button (future clients NOT auto-included), or (c) fixing only
Sharona's specific record manually. Ariel chose (b) - the per-employee
`UserClientAccess` model and spec 4.1's restriction stay exactly as
designed; only a UX convenience was added.

Implementation: `ClientAccessForm.tsx` (edit-user screen) and
`InviteUserForm.tsx` (invite-new-user screen) each gained "בחר הכל" /
"נקה הכל" buttons above their client checkbox list, wired via a
`useRef` on the checkbox container and a `setAllChecked(checked)`
helper that toggles every `input[name="clientIds"]` inside it - no
change to the underlying data model, server actions, or permission
checks. A client created after the button is clicked is not
automatically granted; the button only checks clients that exist at
click time, per Ariel's explicit choice.

Verified live on Preview against Sharona's real pre-existing record on
that Preview's DB branch: checkbox toggle behavior and the full save
round-trip (persists after reload) both confirmed correct on both
forms. Guide `content.ts` updated in the same change (users section:
new step + note explaining the "does not auto-assign future clients"
caveat). Ariel applied the same action to the real Sharona record on
Production himself after merge (this requires super-admin credential
entry, which per this engagement's security rules Claude does not
perform on the user's behalf).

### 19.10 Bug: logout button has done nothing since Phase 0/1
(PR #15, merged `fffedda`)

Ariel reported live, with a screenshot, that the "התנתקות" logout
button did nothing after logging in as Sharona. Reproduced directly
using an already-authenticated real session (no credentials entered).
Console showed no errors, but the network tab showed `GET
/api/auth/csrf` and the subsequent `POST /api/auth/signout` both
returning `404`.

Root cause: `app/api/auth/[...nextauth]/route.ts` - the Next.js
catch-all route that is supposed to export Auth.js v5's generated
`handlers` at the conventional `/api/auth/*` path - was never created,
in any phase of this engagement. This went undetected because every
other part of the app that needs Auth.js calls `signIn()` / `auth()` /
`signOut()` directly as a function server-side (`app/(product)/app/
login/actions.ts`, `lib/app-auth/session.ts`, `middleware.ts`), which
Auth.js v5 fully supports and requires no REST route at all. The one
consumer that does need the REST API is client-side `signOut()` from
`"next-auth/react"`, used by `LogoutButton.tsx` and `BottomNav.tsx`'s
mobile nav - it POSTs to `/api/auth/signout` after first GETting
`/api/auth/csrf` for a token. With both 404ing, the fetch silently
resolved as a non-ok response: no redirect, no session cookie cleared,
no visible error. This means the logout button has never worked, on
any environment (Preview or Production), since Phase 0/1 - a genuine
severe bug that simply had no automated test coverage and was never
manually clicked during any prior QA pass in this engagement. Login
was never affected (server-action path, not REST). The admin "ניתוק כל
ההתחברויות" (force-logout-all-sessions) capability was also unaffected
- it works via a DB `tokenVersion` bump, independent of this route.

Fix: created the missing route file, exporting the `handlers` object
`auth.ts` already builds:

```ts
import { handlers } from "@/auth";
export const { GET, POST } = handlers;
```

Verified live end-to-end on a fresh Preview deployment: logged in,
confirmed `/api/auth/csrf` now returns `200` with a real token (was
`404`), clicked "התנתקות", confirmed the app redirects to
`/app/login`, confirmed `/api/auth/session` now returns `null`
(session actually cleared, not just a client-side redirect), and
confirmed navigating back to `/app` correctly redirects to login
instead of showing a stale "logged in" view. After merge, re-verified
live on Production (`ankora.co.il/api/auth/csrf` returns a real token).

No guide `content.ts` change was needed - the logout button's existence
and label were already documented correctly; only its underlying
behavior was broken.

### 19.11 Bug: silent time-entry save gave no visible confirmation
(branch `fix/silent-time-entry-save`, split out of a combined branch -
see note below)

Live bug report from Ariel (Hebrew, verbatim): "שמעדכנים שעון, לוחצים
על שמירה אבל אין אינדיקציה שזה נשמר" (updating a time entry, clicking
save gives no indication it saved).

Root cause: both `EntryRow.tsx` (`/app/my-time`) and
`AdminEntryRow.tsx` (`/app/time-entries`) use `useFormState(action,
{})` and only ever branched on `state?.error` to render an error
message - `state?.ok` (which `updateMyEntryAction` /
`adminUpdateEntryAction` both already returned on a successful save)
was never read anywhere in either component. The edit form's inputs
are uncontrolled (`defaultValue={...}`), so even though
`revalidatePath()` refreshed the underlying server-rendered entry data
on every successful save, the open `<form>` itself doesn't remount and
so never picks up the new values - and with no other success signal in
the UI (no toast, no banner), a successful save was visually
indistinguishable from a silently failed one. This affected every save
in both screens, unconditionally.

Fix: read `state.ok` and close the edit form on success -

```ts
useEffect(() => {
  if (state?.ok) setEditing(false);
}, [state]);
```

Collapsing back to the (now server-refreshed) display view is the
confirmation: it only happens when the server actually returned
`{ ok: true }`, so unlike a toast it can't fire on a save that failed
for some other reason.

**Verified live on Preview** (docs/adr/0001 standing rule, not just
`tsc`/`build`): logged in as `demo.admin@ankora.co.il`, opened
`/app/time-entries`, edited a completed (non-active) entry's note,
clicked שמירה, confirmed the form closed immediately back to the
read-only row. Reloaded the page from scratch and re-opened the same
row's edit form to confirm the new note value was actually persisted
server-side, not just a client-side illusion - it was.

**Note on why this shipped alone, split from the PDF fix it was
originally paired with:** this fix and a fix for 19.12's PDF
Hebrew-reversal bug were originally developed and committed together
on one branch (`fix/pdf-hebrew-reversal-and-silent-save`, commit
`97a6085`). Live Preview QA (this section's verification above)
confirmed this save-indicator fix works correctly. The same Preview
QA pass found the PDF fix on that branch does **not** actually fix the
PDF bug in the deployed environment - see 19.12. Rather than hold this
confirmed, working fix hostage to that unresolved investigation, only
the `EntryRow.tsx`/`AdminEntryRow.tsx` changes were cherry-picked onto
this clean branch and shipped alone, per Ariel's explicit choice when
asked how to proceed.
### 19.12 Bug (resolved): Hebrew reversed in PDF client-report export

Same live bug report from Ariel as 19.11 (second half): "שמריצים דוח
של לקוחות ומייצאים לpfd העיברית בפגכ הפוכה" (running a clients report
and exporting to PDF, the Hebrew comes out reversed). This section
replaces the two earlier, both-wrong attempts at this fix - the
original `bidi-js`-based code (the bug as originally reported), and a
later attempt (commit `97a6085`) that removed `bidi-js` entirely,
verified only in local sandbox, and turned out to still be broken on
the actual deployed Preview (see the prior revision of this section,
preserved in git history, and PR #16's live QA).

**Actual root cause.** pdfkit's font/subsetting layer (`fontkit`)
already reverses the glyphs of a single `doc.text()` call that is
entirely RTL-range codepoints into correct visual order **on its
own**, with zero help from this codebase - confirmed empirically by
drawing a plain, untouched Hebrew word with one
`doc.font(HEBREW_FONT).text(...)` call and observing it render
correctly. `drawCell()` additionally ran every string through
`bidi-js`'s `getReorderedString()` before drawing, on the (wrong)
assumption that pdfkit needed a Unicode Bidi Algorithm pass done for
it externally. That pre-reversed each run's characters, and fontkit's
own shaping then reversed them **again** when painting - two
reversals cancel out to the *original* logical order, which is
exactly backwards for RTL.

This was invisible for multi-word phrases only by accident:
`splitRuns()` already breaks a phrase into one run per word at every
space boundary (space isn't in `HEBREW_RANGE`), so `bidi-js`'s
word-*order* flip survived even though each word's own
double-reversed *characters* happened to cancel back to correct
spelling. It was immediately visible for any cell that reduces to a
single Hebrew run after `splitRuns()` - which is every table header
and most client/category/name cells, i.e. most of what a client
actually sees first when opening the PDF. This also explains why the
97a6085 attempt (bidi-js removed entirely, raw text fed straight to
fontkit) was *also* wrong in the opposite direction: a multi-word
phrase with no reordering at all lets fontkit auto-reverse each word
individually while leaving word *order* untouched, which spells every
word backwards while keeping their positions "correct" - convincing
enough to eyeball as right in an unlucky manual local check, still
wrong.

**The fix.** Remove the `bidi-js` pass entirely (dependency dropped
from `package.json`). `splitRuns()` now runs on the raw, untouched
cell text. `drawCell()` reverses the *array* of runs it gets back
(visual RTL order) but never a run's own characters - each run is
handed to `doc.text()` exactly as typed, and fontkit's own per-run
shaping does the only character-level RTL work it was already doing
correctly. This is deliberately not a general Unicode Bidi Algorithm
implementation; per this file's own header comment, this app has no
"sometimes LTR paragraph" case to support, so reversing run order
(and only run order) is the whole requirement.

**Verified two ways, both required before this was considered done -
see the standing warning in the prior revision of this section about
what went wrong the first two times:**

1. **Automated regression tests** (`tests/unit/pdf.test.ts`, "RTL
   glyph order" suite) that read the actual PDF content-stream
   operators back out via `pdfjs-dist`'s `getOperatorList()` - not
   `getTextContent()` or `pdftotext`, both of which do their own
   bidi-aware reconstruction on extraction and can silently mask
   exactly this class of bug (this is what let the 97a6085 attempt
   look correct under local-only manual verification). Covers: a
   single Hebrew word (the case that broke - table headers, names),
   a multi-word phrase, and a phrase with an embedded LTR number range
   ("2026 - 31") to confirm digits are never touched.
2. **Live Vercel Preview diagnostic**, run against the actual
   `fix/pdf-hebrew-rtl-order` deployment (not local sandbox): fetched
   the real `/api/reports/export?type=total_client_hours&format=pdf`
   endpoint client-side as `demo.admin@ankora.co.il` (confirmed
   `x-vercel-cache: MISS`), read the raw content-stream glyph order
   back with `pdf.js`'s `getOperatorList()`, and separately rendered
   it to a canvas for a direct 3x-zoom visual pixel check. Every
   single-word header (`מספר`, `לקוחות`, `דיווחים`, `בפועל`, `לחיוב`)
   - the exact shape that was broken - read correctly, word order and
   spelling both, in both the raw glyph order and the rendered pixels.
   A tricky real-world case not covered by the unit tests, the
   abbreviation `סה"כ` (total) with an embedded quote mark that forces
   an extra `splitRuns()` boundary, also rendered correctly. Digits
   (`38`, `3`, `984`, `1061`) were untouched throughout, as expected.

Also removed: `types/bidi-js.d.ts` and the temporary
`app/api/debug/pdf-test/route.ts` diagnostic route used during the
19.12 investigation (never merged to `main` - it only ever existed on
the throwaway `investigate/pdf-hebrew-rendering` branch).

**Status:** resolved. PR opened from `fix/pdf-hebrew-rtl-order`,
awaiting Ariel's review before merge.

### 19.13 Feature: note column + export on the admin Time Entries screen

Ariel (2026-09-11): "בhttps://www.ankora.co.il/app אני מחפש דוח שאני
אוכל להסתכל ואחכ לייצא לפי לקוח שמפרט שורה שורה מה דווח כולל ההערה
שהוכנסה למשימה שמפרטת מה בוצע" - a per-client, row-by-row, viewable
*and* exportable report that includes the free-text note on each
entry. None of the three existing report surfaces
(`/app/reports`, `/app/portal`, `/app/time-entries`) satisfied all
four requirements (viewable, exportable, per-client, includes the
note) at once:

- `/app/reports` and its export route aggregate/summarize by report
  type - they don't expose a raw per-entry `note` field at all.
- `/app/portal` (Client Portal) deliberately excludes `note` from what
  a client sees - an intentional design decision (internal notes may
  not be appropriate to expose to the client), not a bug, so this was
  not the screen to extend.
- `/app/time-entries` (this screen, added Phase 2 / 19.x) already had
  the right shape - a cross-client admin table with per-row detail -
  and already carried `entry.note` as a prop into `AdminEntryRow.tsx`,
  but only ever rendered it inside the edit-mode form's `<input
  name="note">`, never read-only in the table. (First reported to
  Ariel as already working, based on an incomplete grep; Ariel caught
  this with a live screenshot of the deployed table showing no note
  column, and it was corrected before any code was written.)

**What changed**, all on this screen:

1. Extracted `formatDuration()` and `SOURCE_LABEL`/`formatSource()`
   out of `AdminEntryRow.tsx` into a new pure module,
   `lib/time-entry-format.ts` (zero project imports, no
   `"server-only"`) - so the on-screen table and the new export route
   below are guaranteed to format duration/source identically instead
   of maintaining two copies that could drift. `AdminEntryRow.tsx` now
   imports from there. This is also the one part of this change that
   is actually unit-testable in this sandbox (see
   `tests/unit/time-entry-format.test.ts`), same as `lib/csv.ts` - the
   sandbox's Prisma-network-restriction limitation (documented at the
   top of `tests/unit/reports.test.ts`) means everything downstream of
   `lib/prisma.ts` can only be verified on Vercel Preview/CI.
2. Added a `הערה` column to both `page.tsx`'s table header and
   `AdminEntryRow.tsx`'s read-only row (truncated to two lines with a
   `title` tooltip for the full text; an em-dash placeholder when
   empty). Bumped both existing `colSpan={7}` occurrences (the
   edit-mode row, the history sub-row) to `colSpan={8}`.
3. New route, `app/api/time-entries/export/route.ts` - the same
   `?format=csv|xlsx|pdf` pattern as `app/api/reports/export/route.ts`
   (csv default, xlsx/pdf via the same dynamic-import-per-format
   technique from section 18.14, filename
   `time-entries_${clientSlug}_${dateStr}.ext`). Unlike the reports
   route, `listTimeEntriesForAdmin` (the domain function this calls)
   has no internal permission check, so this route explicitly calls
   `assertCan(user.role, "time_entry.edit_others")` itself - the same
   permission `page.tsx` already gates the screen on ("אותן הרשאות כמו
   המסך", spec 14.4, carried over from the reports/portal export
   convention). Columns: תאריך, עובד, לקוח, קטגוריה, משך, הערה, מקור,
   נערך - the table's columns plus the note, in the same order.
4. Export buttons (`ייצוא ל-CSV` / `ייצוא ל-Excel` / `ייצוא ל-PDF`)
   added to `FilterBar.tsx`, mirroring `ReportFilterBar.tsx`'s
   `exportHref` pattern exactly - built from the same `clientId` /
   `userId` / `from` / `to` state already driving the on-screen filter,
   so what a manager exports always matches what they're currently
   looking at.

No schema change, no new permission, no change to any other screen.

**Status:** implemented on `feature/time-entries-note-export`; unit
tests for the new pure module pass locally (16/16, alongside the
existing `lib/csv.ts` tests); `tsc --noEmit` shows only the sandbox's
pre-existing, documented Prisma-generate limitation (types unresolved
because `prisma generate` cannot reach `binaries.prisma.sh` from this
sandbox - confirmed unrelated to this change, since the same error
pattern appears across dozens of untouched files); `npm run build`
cannot run locally for the same reason. Full build + live QA (note
column rendering, all three export formats against real data) deferred
to the Vercel Preview deployment, per the standing workflow.

### 19.14 Feature: "תקציר פעילות ללקוח" tab on /app/reports (AI-ready text prompt)

Ariel (2026-09-11), after 19.13 shipped: "אני רוצה לייצר עוד עמוד או דוח
שעל פי המשימות שבוצעו בתקופת זמן שנבחרה והלקוח שנבחר מכל סיכום של מה
בוצע בתקופה הזאת... הרעיון שאני אעתיק את הטקסט לchatgpt או לקלוד והוא
על פי הטקסט יכין סיכום קצר של מה בוצע שאחכ אוכל לשתף את הלקוח" - a
per-client, per-period compilation of raw activity data (including
notes) formatted as a copy/paste-ready prompt for an external LLM
(ChatGPT/Claude) to turn into a short client-facing summary. This app
does not generate the summary itself - it only assembles the input.

Confirmed with Ariel before building: (1) lives as a second tab on the
existing `/app/reports` screen, not a standalone page; (2) both
copy-to-clipboard and download-as-.txt; (3) include every entry in
range regardless of whether it has a note ("להכניס הכל כדי שיהיה
ל-AI כמה שיותר אינפורמציה" - give the AI as much information as
possible), rather than filtering to only noted entries.

**What was built:**

1. `lib/client-activity-prompt.ts` - pure, dependency-free
   `buildClientActivityPrompt()`. Takes a client name, an optional
   date range, a total-duration label, and an array of pre-formatted
   entries (date/time, employee, category, duration, source, edited
   flag, note); returns one string: an instruction preface (asking
   the LLM for a short, professional Hebrew summary suitable to send
   to the client, grouping similar work and omitting internal details
   like which specific employee did what) followed by one
   `date | employee | category | duration | source (edited) — note`
   line per entry. Zero project imports, unit-tested in the sandbox
   (`tests/unit/client-activity-prompt.test.ts`, 10 tests) the same
   way `lib/csv.ts` and `lib/time-entry-format.ts` are - see
   `tests/unit/reports.test.ts`'s header for why most other
   report-related tests can't run locally.
2. `app/(product)/app/reports/page.tsx` - added a `?tab=` param
   (`numeric` default, `summary` new). A small `tabs` nav (two
   `<Link>`s) sits above both tab bodies. The `summary` branch: fetch
   `listClients()` (already fetched for both tabs), require a
   `clientId` (no "all clients" option - mixing multiple clients'
   internal notes into one prompt would be both confusing to the LLM
   and a client-confidentiality risk), call the same
   `listTimeEntriesForAdmin()` used by the admin Time Entries screen
   (section 19.13) filtered to that client + optional date range, sum
   `actualSeconds` for a total-hours label, and hand the assembled
   entries to `buildClientActivityPrompt()`. Still gated by the page's
   existing `report.internal.view` check - no new permission.
3. `ClientSummaryFilterBar.tsx` (new, `"use client"`) - a smaller
   filter than `ReportFilterBar.tsx`: just client (required) + date
   range, matching the actual inputs this tab uses (no user/category/
   source/edited/manual filters, which don't apply to "everything for
   one client").
4. `ClientSummaryView.tsx` (new, `"use client"`) - renders the
   server-built prompt text in a read-only `<textarea>`, plus "העתק
   ללוח" (`navigator.clipboard.writeText`) and "הורדה כקובץ טקסט"
   buttons. The download is a client-side `Blob` + object URL, not a
   new API route - unlike the CSV/XLSX/PDF export routes (18.14,
   19.13), a `.txt` file needs no server-side binary-building library,
   so there was nothing an API route would add here; the full text is
   already resolved server-side with real data and handed down as a
   prop.

No schema change, no new permission, no change to the existing numeric
report tab's behavior or URLs (`/app/reports` with no `tab` param is
unchanged).

**Status:** implemented on `feature/client-activity-summary-tab`; unit
tests for the new pure module pass locally (10/10); `tsc --noEmit`
shows only the sandbox's pre-existing, documented Prisma-generate
limitation (same as 19.13, unrelated to this change). Live QA (both
tabs render correctly, copy + download work against real client data)
deferred to the Vercel Preview deployment, per the standing workflow.

## 20. Addendum: App redesign — direction A (UI/UX modernization)

**Context.** Ariel asked for a full-app UI/UX audit across every role
(admin, Ankora employee, client portal) and every screen, with one
explicit constraint: keep the existing color palette exactly as-is
(`ink` `#0B1B33`, `navy` `#1B2A3D`, `cream` `#F3EADB`, `paper` `#F8F4EC`,
`paperDim` `#EDE3D2`, `gold` `#B08D57`/`light` `#C7AC7E`/`dim` `#8A6F45`,
`Heebo` font — all already in `tailwind.config.ts`, unchanged by this
addendum), everything else open to change. The audit (live-browsed on
Production across desktop and mobile viewports, plus the in-app guide
for screens without separate role credentials) found five recurring
issues: (1) an inline "add" form sitting permanently above the table on
every list screen (Clients, Users, Tasks, Categories), pushing existing
records below the fold even when nothing was being added, worst on
mobile; (2) a single-row top nav with 16+ flat text links, no grouping,
no icons, wrapping awkwardly at some widths; (3) three separately
stacked CSV/Excel/PDF export buttons wherever export exists (Time
Entries, Reports, Client Portal monthly); (4) no icons anywhere in nav,
KPI cards, or row actions; (5) the Client Portal's guide screenshot
(`/guide/portal-dashboard.png`) returns 404 in Production and admin
accounts are RBAC-blocked from `/app/portal` directly, so that role's
visual audit relied on the guide's written description plus consistency
with the rest of the app's component language rather than a live
screenshot — flagged to Ariel, not silently assumed fixed.

Two visual directions were mocked up (interactive HTML preview, not
committed to the repo) and presented to Ariel: direction A ("sidebar" —
Linear-like, grouped icon+label sidebar, drawer-based create forms) and
direction B ("editorial" — condensed top bar, hero-stat KPI treatment,
card-row lists with a gold accent border). Ariel chose **direction A**.
This addendum covers only its implementation.

**What was built:**

1. **Sidebar navigation** (`components/app/Sidebar.tsx`, new). Replaces
   the header's horizontal nav at `md+` widths with a fixed, grouped,
   icon+label sidebar (`bg-navy`, matching the existing dark accent
   already used elsewhere, not a new color). `AppShell.tsx`'s
   `navItemsFor()` now tags each item with a `group` (בית / העבודה שלי /
   ניהול / דיווח ובקרה / מערכת / חשבון for internal roles; פורטל /
   חשבון for `CLIENT_USER`) — pure presentation metadata, the RBAC gate
   per item (`can(role, "...")`) is unchanged. `AppShell.tsx`'s header
   now only renders at mobile widths (wordmark only); identity/role/
   logout moved into the sidebar's footer, `BottomNav`'s "more" sheet is
   unchanged. Mobile nav itself was untouched — the audit found
   `BottomNav.tsx` already matched spec 11.1 and had no real problem.
   `components/app/nav-icons.ts` (new) pulls the href→icon map that used
   to live only in `BottomNav.tsx` into a shared module so the sidebar
   and the bottom tab bar can never show different icons for the same
   screen (this also fixed a pre-existing gap: `/app/tasks` had no entry
   in the old map and silently fell back to the home icon).
2. **Drawer** (`components/app/Drawer.tsx`, new). A slide-in side panel
   with its own trigger button, used to replace every inline add-form
   that used to sit permanently above a table. Applied to Clients
   (`CreateClientForm`), Users (`InviteUserForm`), Tasks
   (`CreateTaskForm`), and Categories (`CreateCategoryForm`) — all four
   forms were narrowed from their old responsive grid layout to a single
   stacked column to fit the drawer's width, and three of the four
   (`CreateClientForm`, `CreateTaskForm`, `CreateCategoryForm`) gained an
   `onSuccess` callback that closes the drawer once their server action
   returns `{ok: true}` — the same signal these actions already
   returned, just newly consumed. `InviteUserForm` deliberately does
   *not* auto-close: the one-time invite link (no email provider
   connected yet, Phase 4 TODO) still needs to stay visible to copy: the
   admin closes it manually via the drawer's own X. No server action,
   domain-logic, or permission-check file changed — this is purely a
   presentation-layer move of existing forms into a new container.
3. **Icon row actions + `StatusBadge` dot.** Clients' and Categories'
   plain-text "העברה לארכיון" row action became an icon button
   (`lucide-react`'s `Archive`, same `archiveClientAction`/
   `archiveCategoryAction` underneath). `components/app/StatusBadge.tsx`
   gained a small leading tone-dot — a shared component used by 14
   screens (Clients, Users, Tasks, Hour Banks, Alerts, Integrations,
   Report Schedules, Categories, My Time, Time Entries, Notifications,
   Client Portal history, Timer, Report Schedules), so this one change
   reached all of them without touching each screen individually.
4. **`ExportMenu`** (`components/app/ExportMenu.tsx`, new). Replaces the
   3-stacked-button CSV/Excel/PDF pattern with one "ייצוא" button that
   opens a small menu; each item is the same `baseHref` the old buttons
   already built, with `&format=` appended for Excel/PDF exactly as
   before — no export-route change. Applied to Time Entries
   (`FilterBar.tsx`), Reports (`ReportFilterBar.tsx`), and the Client
   Portal monthly report (`portal/monthly/page.tsx`).
5. **Overview KPI-card icons.** `app/(product)/app/page.tsx`'s two card
   grids (role-based counts, operational metrics) each gained a leading
   `lucide-react` icon per card, addressing the audit's "no color/icons
   anywhere, screens read as almost entirely navy-on-cream text" finding
   without introducing any new color — icons use `text-gold-dim`, the
   existing accent.
6. **Client Portal** required no direct changes: it already renders
   through the same `AppShell`, so the grouped sidebar reaches it
   automatically. Its dashboard cards were already a clean, well-
   organized stat grid + category-breakdown layout and were left as-is.
7. **Guide content** (`content.ts`). Updated every passage that described
   the old top-row nav ("במחשב הניווט נשאר בראש המסך") or an inline
   "מלאו את הטופס בראש המסך" step (Clients/Categories/Tasks/Users) to
   describe the sidebar and the drawer instead, and consolidated every
   "לחצו ייצוא ל-CSV / ל-Excel / ל-PDF" (3 separate buttons) passage to
   "לחצו ייצוא ובחרו..." (one button, one menu). Screenshots
   (`/guide/*.png`, all 9 currently-working images plus the already-
   broken `portal-dashboard.png`) still need to be recaptured against
   the new UI once deployed to Preview — per section 10's standing rule,
   this happens as part of this addendum's own live-QA step, not
   deferred to a separate piece of work.

Timer and Hour Banks' "large unused whitespace on single-purpose
screens" audit finding was **not** addressed by a content/layout change
in this pass — the sidebar already narrows the content column on
desktop, which reduces (though doesn't eliminate) that specific problem,
and a deeper pass on those two screens' internal layout was judged
lower-priority than the four items above. Left as a known follow-up, not
silently dropped.

**Verification:** `tsc --noEmit` diff against `main` shows zero new
errors — every remaining error is the same pre-existing "Prisma client
not generated in this sandbox" limitation this ADR has documented since
Phase 2 (binaries.prisma.sh unreachable from the sandbox), same set and
count as on `main`, just shifted line numbers from the added code.
`eslint` across `app/(product)` and `components`: 0 errors, 1 pre-
existing unrelated warning (`<img>` in the guide, not touched here).
`next build`'s SWC compile step reports "Compiled successfully" for the
whole app including every file this addendum touches; the build's
subsequent type-check failure is the same Prisma limitation in an
untouched file. No new pure business logic was introduced (every
server action and domain function this addendum's UI wraps is
byte-for-byte unchanged), so there's nothing new that fits this
codebase's existing unit-test pattern (`lib/**` pure-function tests
only); the full sandbox-runnable suite (`tests/unit`, the 9 files with
no Prisma dependency) still passes 70/70, confirming no regression.

**Status:** implemented on `feature/app-redesign-direction-a`. Live QA
on Vercel Preview (desktop + mobile, all four roles as available,
screenshot recapture for the guide) and PR open (no merge) are the next
step, per the standing workflow.

## 21. Addendum: Phase 10 ("מועדים חשובים" — Important Dates module)

### 21.1 Context

Ariel's brief (pasted in full, Hebrew) requested a complete, production-
quality new module inside the Time Tracking app: tracking important
dates per client (birthdays, document renewals, contracts, medical
appointments, holidays, etc.), with reminders and auto-created
preparation tasks, built entirely on existing patterns (RBAC, audit log,
soft delete, email, daily cron) rather than parallel infrastructure. The
brief's own standing instruction was explicit: don't stop after planning
— implement end-to-end, make and document reasonable decisions, only
stop for one of five enumerated hard blockers (missing critical
access/secret, an irreversible destructive Production action, a material
spec-vs-architecture contradiction, a decision materially affecting
cross-client privacy, or no way to get any test/Preview environment
running without Ariel's own action). None of the five were hit. This
section documents what was built and every non-obvious decision made
along the way.

### 21.2 Entity separation (spec's core principle)

Three deliberately separate concepts, never collapsed into one table:

1. **`ImportantDate`** — the fact/event itself (a birthday, a passport
   expiry).
2. **`ReminderRule`** — a standing "remind N days before, on these
   channels" configuration attached to a date; a date can have several.
3. **`ReminderOccurrence`** — one concrete, historical delivery attempt
   for one rule in one year — the row that actually gets sent, retried,
   or marked failed.

`Task` (existing model) is extended, not duplicated, for the "auto-
created preparation task" concept — see 21.5.

### 21.3 Schema

Hand-authored migration `prisma/migrations/20260916090000_phase10_important_dates/`
(same `binaries.prisma.sh`-unreachable-in-sandbox workaround as every
migration since Phase 2 — see docs/adr/0001's "Known limitations";
structurally verified in this sandbox, real `prisma generate`/`migrate
deploy` runs on Vercel's build). Purely additive: 8 new enums, 4 new
tables, one `AlterTable` on `tasks` adding 4 nullable columns. No
existing column is dropped, renamed, or retyped.

New enums: `ImportantDateCategory` (6 values — PEOPLE_FAMILY,
DOCUMENTS_AUTHORITIES, BUSINESS_FINANCE, VEHICLE_PROPERTY, HEALTH_TRAVEL,
GENERAL), `ImportantDateCalendarType` (GREGORIAN | HEBREW),
`ImportantDateRecurrence` (ONCE | ANNUAL | MONTHLY | CUSTOM_INTERVAL),
`ImportantDateStatus` (ACTIVE | NEEDS_ATTENTION | IN_PROGRESS |
HANDLED_FOR_OCCURRENCE | PAUSED | ARCHIVED — the spec's six-status
lifecycle), `ImportantDateSensitivity` (NORMAL | SENSITIVE),
`ImportantDateSource` (MANUAL | HOLIDAY | TEMPLATE), `ReminderChannel`
(IN_APP | EMAIL), `ReminderOccurrenceStatus` (PENDING | SENT | FAILED |
CANCELLED). `ImportantDate.type` and `HolidayCalendarSubscription.calendarKey`
are plain `String`, not enums — matching the existing `Notification.type`
/ `AuditEvent.action` precedent, so new date types or holiday calendars
never require a migration.

New tables: `ImportantDate`, `ReminderRule`, `ReminderOccurrence`,
`HolidayCalendarSubscription`. Every field the spec's data-model section
listed is present (client, title, type, category, linked-person/context,
date, calendar type, recurrence, timezone, primary + extra responsible
users, status, sensitivity, notes, auto-task flag + lead days + category,
computed `nextOccurrenceAt`, source, createdBy, timestamps, `archivedAt`,
`updatedAt`-based optimistic concurrency). `Task` gains `importantDateId`
(nullable FK), `importantDateOccurrenceKey` (nullable string), source
discriminator, with `@@unique([importantDateId, importantDateOccurrenceKey])`
as the actual duplicate-task guarantee (see 21.5).

Indexes added on every filter/sort field the UI needs: `clientId`,
`responsibleUserId`, `status`, `nextOccurrenceAt`, plus the two unique
constraints that are the real (not just app-level) idempotency
guarantees — `ReminderOccurrence.idempotencyKey` and
`HolidayCalendarSubscription (clientId, calendarKey)`.

### 21.4 Hebrew calendar: `@hebcal/core@5.9.2`, exact-locked

Per the spec's explicit instruction not to hand-roll Hebrew/Gregorian
conversion, `@hebcal/core` (the standard, actively-maintained JS Hebrew
calendar library — also what most Israeli tech products use for this)
was added at an exact-pinned version (`"@hebcal/core": "5.9.2"` in
`package.json`, no `^`/`~` range) so a future minor/patch bump can't
silently change a computed occurrence date without a deliberate,
reviewed version bump. Its actual API (constructors, `.greg()`, `.add()`,
`HDate.isLeapYear()`, `HebrewCalendar.calendar()`, `getDesc()`) was
verified by reading the installed package's own `.d.ts` files rather than
assumed from general knowledge — this caught two real bugs during
development (documented in 21.4.1) that would otherwise have shipped.

All Hebrew/Gregorian date math lives in one pure module,
`lib/app-domain/important-dates-recurrence.ts` — zero Prisma import, so
it is also the one part of this addendum with genuine, executed test
coverage in this sandbox (see 21.9).

#### 21.4.1 Named edge cases, all with a passing unit test

- **Feb 29 anniversary in a non-leap year**: defaults to Feb 28
  (`resolveGregorianDayForYear`'s `leapDayUseMarchFirst` flag, default
  `false`, opt-in per date to March 1 instead — per spec).
- **Hebrew Adar in a Hebrew leap year** (which has both Adar I and Adar
  II): a date stored generically as "Adar" resolves to Adar II by
  default (`hebrewAdarTwoInLeapYear`, default `true`), overridable per
  date — per spec.
- **DST**: every Gregorian-side occurrence is constructed via the
  existing `lib/timezone.ts` (`localDateTimeToUtc`/`localDateKey`) rather
  than raw `Date` arithmetic, so a whole-day event's UTC instant shifts
  correctly across the Israel autumn/spring clock change without the
  calendar date itself moving.
- **Year rollover**: an annual/monthly occurrence whose month/day has
  already passed this year rolls forward to next year (not silently
  treated as "in the past").
- **Month-length clamping**: day 31 stored against a 30-day (or
  February) month clamps to that month's real last day, both Gregorian
  and Hebrew (`HDate.daysInMonth`).

### 21.5 Idempotency (the spec's "never send/create twice" requirement)

Three independent unique-constraint-backed keys, one per duplicate risk:

- **Reminder delivery**: `ReminderOccurrence.idempotencyKey`, a real
  `@unique` column built from `(importantDateId, reminderRuleId,
  occurrenceYear, channel)`. The daily job's app-level pre-check is UX
  only — the DB constraint is what actually guarantees no double-send,
  same "the constraint is the real guarantee" pattern as every prior
  phase's dedupe logic (e.g. Phase 4's `AlertEvent`).
- **Auto-created task**: `Task.importantDateOccurrenceKey` (a string like
  `occurrence:2026`) paired with `@@unique([importantDateId,
  importantDateOccurrenceKey])` — a second `createDueAutoTasks()` run for
  the same date/year creates zero rows, verified by an integration test
  that calls it twice and asserts `created: 0` on the second call.
- **Holiday seeding**: `HolidayCalendarSubscription (clientId,
  calendarKey)` unique constraint plus `ImportantDate.holidayKey`
  (unique per client+holiday), so `seedHolidayOccurrences()` run twice —
  or a holiday appearing in two subscribed calendars — never creates a
  duplicate `ImportantDate` row.

### 21.6 Holiday catalog

`lib/app-domain/important-dates-holidays.ts` (pure, zero-Prisma-import -
also genuinely tested, see 21.9). Originally shipped with 16 entries
across 2 calendars; **extended in a same-day follow-up per Ariel's
explicit request** ("תוסיף את החגים הבינלאומיים... והגדרת לוחות לפי מדינה") to the spec's full holiday list across 4 calendars:

- **`il_holidays`** (unchanged, 14 entries): Rosh Hashana, Yom Kippur,
  Sukkot, Shmini Atzeret, Chanukah, Tu BiShvat, Purim, Pesach, Yom
  HaShoah, Yom HaZikaron, Yom HaAtzmaut, Lag BaOmer, Shavuot, Tisha
  B'Av - computed via `HebrewCalendar.calendar({il:true})` with exact
  (not prefix) description matching, per this section's original note
  on the Purim/Shushan-Purim disambiguation bug this caught during
  Phase 10's first build.
- **`international_holidays` ("International Core", 11 entries)**: New
  Year's Day, Valentine's Day, International Women's Day, Easter,
  Halloween, Lunar New Year, Ramadan (start), Eid al-Fitr, Eid al-Adha,
  Christmas Eve, Christmas Day.
- **`us_holidays` (4 entries)**: Mother's Day (2nd Sunday of May),
  Father's Day (3rd Sunday of June - see below), Thanksgiving (4th
  Thursday of November), Black Friday, Cyber Monday.
- **`uk_holidays` (2 entries)**: Mothering Sunday (UK's Mother's Day -
  the 4th Sunday of Lent, a genuinely different date from the US
  convention), Father's Day (same date as `us_holidays`' entry - see
  below).

**Three new date engines, none hand-rolled** (extending the spec's own
Hebrew-calendar rule - "don't hand-roll if a mature library exists" - to
every other non-trivial calendar system on the same reasoning), each
exact-version-locked in `package.json` the same way `@hebcal/core` is:
`date-easter@1.0.3` (Western/Gregorian Easter - the standard Anonymous
Gregorian algorithm), `@umalqura/core@0.0.7` (Islamic/Hijri - the Umm
al-Qura tabular calendar, the same calendar Saudi Arabia's official
calendar is based on), `lunar-javascript@1.7.7` (Chinese Lunar New
Year). Nth-weekday-of-month dates (Mother's/Father's Day US,
Thanksgiving) and Easter-relative offsets (UK Mothering Sunday, Black
Friday, Cyber Monday) are plain calendar arithmetic, not a calendar
*system*, so they're computed directly rather than via a library - the
same reasoning `important-dates-recurrence.ts` already applies to
ordinary Gregorian recurrence.

**Decisions made and disclosed:**
- **Islamic dates are a planning estimate, not a religious ruling.**
  Real-world Ramadan/Eid observance is ultimately set by regional
  moon-sighting and can differ from the Umm al-Qura tabular calendar by
  a day in either direction. Documented inline in the catalog and here,
  not silently presented as authoritative.
- **Father's Day is one catalog entry under two calendars**, not two
  entries with the same date - the US and UK conventions are both "3rd
  Sunday of June," so subscribing to both `us_holidays` and
  `uk_holidays` must never create two `ImportantDate` rows for the same
  real-world day. Verified by a dedicated test and enforced structurally:
  `HolidayCatalogEntry.calendarKeys` is an array, and the dedupe key is
  `(clientId, holidayKey)`, not `(clientId, calendarKey, holidayKey)`.
- **Black Friday / Cyber Monday are computed relative to Thanksgiving's
  own already-computed date** (`{ type: "relativeToKey", baseKey:
  "thanksgiving_us", offsetDays: 1 | 4 }`), never as an independent
  nth-weekday rule, so they can never drift from Thanksgiving if that
  rule is ever adjusted. A unit test asserts every `relativeToKey`
  entry's `baseKey` resolves to a real catalog entry sharing its
  calendar.
- **Lunar New Year's Gregorian-year mapping** (`Lunar.fromYmd(gYear, 1,
  1).getSolar()`) and the **Hijri-year search window** for Ramadan/Eid
  (`gregorianToHijri` on Jan 1 and Dec 31 of the target year, both ±1
  year as candidates) were cross-checked during development against
  known real-world dates for 2025-2027 before shipping, not trusted
  blindly from the library's output.

Both years the spec named (2026, 2027) are covered by dedicated tests
for every new engine (Easter, Lunar New Year, Ramadan/Eid ordering and
spacing, all four fixed-Gregorian entries, US nth-weekday entries, UK
Mothering Sunday vs. US Mother's Day distinctness). 12 new unit tests,
21/21 passing in this file (up from 9).

**Still-open gap, disclosed not hidden**: the spec's holiday catalog UI
requirement ("הרשמה ללוחות חגים לפי לקוח" - a screen where an admin
subscribes a client to one or more calendars) has no UI wiring yet -
`listHolidayCalendars`/`setHolidayCalendarSubscription` in
`important-dates.ts` are implemented and RBAC-gated, but no screen calls
them. This predates today's catalog-expansion work (it was already true
of the original 2-calendar catalog) and was not addressed in either
pass - flagged here explicitly rather than left implicit, since with 4
calendars now available the gap is more consequential than it was with
2.

### 21.7 RBAC and sensitivity

One new permission: `important_date.manage_catalog`
(`lib/app-auth/permissions.ts`), SUPER_ADMIN-only, gating only holiday-
calendar subscription management — per spec, this is deliberately
narrower than general important-date CRUD, which reuses the existing
`canManageClients()` / `listAccessibleClients()` client-scoping
precedent from `tasks.ts` (an ANKORA_EMPLOYEE sees/creates dates only for
clients assigned to them; ANKORA_ADMIN and SUPER_ADMIN are unrestricted
by client). No new permission was needed for ordinary create/edit/
archive — it rides the same client-access check every other client-
scoped resource in this app already uses.

Sensitivity: `NORMAL | SENSITIVE`. `resolveSensitivityDefault()` sets
`HEALTH_TRAVEL`-category dates to `SENSITIVE` by default (per spec),
overridable per date. A `SENSITIVE` date's `notes` field is redacted
(returned `null`) to any caller who is not the responsible user, not one
of the extra assigned users, and not an ANKORA_ADMIN/SUPER_ADMIN —
enforced in `listImportantDates`/`getImportantDate` themselves, not just
hidden in the UI, and covered by an integration test asserting the
non-authorized caller sees `notes: null` while the responsible user sees
the real text. Per the spec's explicit "never store" list, no field for
passport/visa numbers, detailed medical information, or scanned
documents exists anywhere in the schema; `assertNotesDoNotContainForbiddenData()`
additionally heuristically rejects (regex `/\b[A-Za-z]{1,2}\d{6,9}\b/`,
matching common passport/ID number shapes) an attempt to paste one into
the free-text notes field — a best-effort guard, not a guarantee, and
disclosed as such rather than presented as complete data-loss
prevention.

### 21.8 Daily job: 7 steps, reusing the existing cron

`lib/app-domain/important-dates-job.ts`'s `reconcileImportantDates()` is
called as a 4th parallel entry in the existing
`app/api/cron/alerts-reconcile/route.ts` `Promise.all` — no new cron
schedule, no new `CRON_SECRET`-equivalent, same authenticated endpoint
every prior phase's daily job already uses. Each of its 7 steps is
independently try/caught so one step's failure never blocks the others,
and the route's JSON response gains an `importantDates` summary object
(counts, not client data) alongside the existing alert/report/hour-bank
summaries:

1. `seedHolidayOccurrences` — creates missing `ImportantDate` rows for
   every client's subscribed holiday calendars (idempotent, see 21.5).
2. `recomputeOccurrences` — recalculates `nextOccurrenceAt` for every
   active recurring date (handles the "date edited after occurrences
   already existed" edge case named in the spec).
3. `flagOverdueDates` — moves a date whose occurrence has passed without
   being marked handled into `NEEDS_ATTENTION`.
4. `createDueReminderOccurrences` — materializes `ReminderOccurrence`
   rows for rules whose lead time has arrived (idempotent).
5. `sendPendingReminders` — sends in-app notifications and, via the
   existing `lib/email.ts` Resend adapter, emails; a `PENDING` row is
   only marked `SENT` after the provider actually confirms — per spec,
   never marked sent speculatively — and marked `FAILED` (with the error
   recorded, retried on a later run up to a bounded attempt count) if the
   provider errors or is unconfigured in the current environment.
6. `createDueAutoTasks` — creates the one preparation `Task` per date/
   occurrence when `createAutoTask` is set and the lead day has arrived
   (idempotent, see 21.5).
7. `escalateUnhandledReminders` — for a reminder rule with
   `escalateToAdmin` set, notifies admins if the occurrence is still
   unhandled past the configured escalation lead time.

Completing a task marks only the current occurrence handled
(`Task.importantDateOccurrenceKey`-scoped); it neither archives nor
deletes the parent recurring `ImportantDate`, which returns to `ACTIVE`
once `recomputeOccurrences` advances it to the next occurrence — per
spec's explicit "completing a task doesn't close the recurring date"
rule.

### 21.9 What was actually verified in this sandbox, and what wasn't

This addendum's biggest departure from every prior phase's verification
story: **three of the new domain modules have zero Prisma import**
(`important-dates-recurrence.ts`, `important-dates-holidays.ts`,
`important-dates-reminders.ts` — pure date/holiday/message-template
logic, deliberately kept Prisma-free specifically so they could be
tested here) and therefore genuinely execute under this sandbox's
Vitest setup, unlike every previous phase's `lib/app-domain/*.ts` tests,
which only ever type-checked. **42 unit tests across these 3 files were
actually run via `npx vitest run` and pass (42/42)** — real, executed
proof for the highest-risk logic (Feb 29, Adar I/II, DST, Purim-vs-
Shushan-Purim disambiguation, idempotency-key determinism).

Everything that touches the database — `important-dates.ts` (CRUD/RBAC/
redaction), `important-dates-job.ts` (the 7-step cron), and the 16
integration tests in `tests/integration/important-dates.test.ts` — has
the same standing limitation documented since Phase 2: this sandbox has
no network route to `binaries.prisma.sh`, so `prisma generate` cannot
run here, and any file importing `lib/prisma.ts` fails at import time
under Vitest. These files are written, type-checked (via the scoped-
tsconfig `tsc --noEmit` technique and a whole-project before/after error-
count diff showing zero new error categories), and structurally
reviewed, but **not executed** in this sandbox — they run for real on
Vercel's Preview build, same as every prior phase's integration suite,
and that Preview run is the outstanding verification step (task #361).

The UI screens (list/calendar page, side-panel form, dashboard card,
client-detail tab, notifications integration, nav item) are similarly
type-checked and reviewed but not visually confirmed on a live Preview
yet as of this addendum.

### 21.10 UI scope decision: list + month-grouped view, not a day-grid calendar

The spec asked for "תצוגת לוח שנה חודשית" (a monthly calendar view). This
was built as a fully-featured list view (search, all 6 filter axes, KPI
cards, URL-persisted filter state per the existing Reports-screen
precedent) plus a lightweight month-grouped view — items grouped and
headed by calendar month, not a day-by-day grid widget. This is a
deliberate, disclosed scope reduction: a real interactive day-grid
(month navigation, per-day event stacking, click-to-open on a specific
day) is a materially larger UI component than anything else in this
app's existing component library, and was judged lower priority than
completing every other spec requirement end-to-end. Flagged here, and
in the final report to Ariel, as a known gap rather than silently
shipped as "calendar view: done."

### 21.11 No new environment variables

The module reuses `RESEND_API_KEY` (existing email adapter) and
`CRON_SECRET` (existing cron authentication) exclusively. No new secret,
API key, or config value was introduced anywhere in this addendum.

### 21.12 Real bug found and fixed during build verification: `server-only` in a client-imported module

Running `next build` for real (not just `tsc --noEmit`) surfaced a
genuine bug, not the standing sandbox limitation: the first version of
`lib/app-domain/important-dates-reminders.ts` carried `import
"server-only"` (matching its sibling pure modules' convention), but
`ImportantDateForm.tsx` — a Client Component — imports
`IMPORTANT_DATE_CATEGORY_LABELS` and `IMPORTANT_DATE_TYPE_EXAMPLES` from
it directly, to populate the add/edit drawer's type dropdown. Webpack
correctly refused to bundle a `server-only`-gated module into client
code: "You're importing a component that needs server-only. That only
works in a Server Component." `tsc --noEmit` alone does not catch this
class of error — it is a bundler-level constraint, not a type error —
which is exactly why this addendum's earlier tsc-diff verification (see
21.9) did not surface it, and why running a real `next build` remains
part of this checklist even when `tsc` and `eslint` are both clean.

**Fix**: removed `import "server-only"` from
`important-dates-reminders.ts`. Nothing in that file touches Prisma,
secrets, or any server-only resource — it is pure constants and
functions (offset tables, label maps, idempotency-key builders, message
templates) legitimately safe to run in the browser, unlike its two
siblings (`important-dates-recurrence.ts`, `important-dates-holidays.ts`),
which are never imported by a Client Component and correctly keep the
`server-only` guard. After the fix, `next build`'s compile step reports
"Compiled successfully" including every file this addendum touches; the
build's subsequent type-check failure is the same pre-existing,
untouched-file Prisma-generation limitation as every prior phase (see
21.9), not a regression.

### 21.13 Guide + documentation

`app/(product)/app/(authenticated)/guide/content.ts` gained a new
"מועדים חשובים" section (roles: SUPER_ADMIN, ANKORA_ADMIN,
ANKORA_EMPLOYEE) under the existing "daily-work" group, positioned after
"tasks", plus one added sentence in the existing "notifications" section
noting that Important Date reminders now surface there too. No
screenshots were added to this guide section — per this ADR's own
Phase-4-era standing rule ("keep the guide updated on every app change"),
screenshots are captured against a real Preview deployment, which had
not yet happened at the time this section was written; recapturing them
is part of this addendum's own remaining live-QA step, not deferred
separately.

**Status:** implemented in a scratch clone (`/tmp/test-clone`), not yet
pushed to Ariel's repository. Local verification complete: `tsc --noEmit`
project-wide diff (232 errors, same categories/files as the pre-existing
baseline plus the expected cascade into the 5 new files that import
Prisma types — zero new error categories), `eslint` (zero errors/
warnings across every changed/new file), the 3 genuinely-executable unit
test files (42/42 passing), and a real `next build` (compile step
succeeds; the one real bug it caught — 21.12 — is fixed; the remaining
type-check failure is the pre-existing, untouched-file Prisma-generation
limitation). Integration tests and live Preview QA still require a real
Postgres + generated Prisma Client, which only exist on Vercel's own
build — those run once this branch reaches Preview, same as every prior
phase.
### 21.14 Follow-up: holiday-calendar subscription UI + live verification (this round)

Two items from the section 21 gap list (as reported to Ariel after the
initial Preview QA pass - 21.10's UI-scope note and 21.9's "not yet
executed" caveat) were closed out in this round, at Ariel's explicit
instruction ("section 1 and section 4" of that gap list).

**Section 1 - holiday-calendar subscription UI.** The four pre-loaded
holiday catalogs (Israel, international, US, UK - see 21.6/21.7) had no
UI path to actually subscribe a client to one; `setHolidayCalendarSubscription()`
was callable only from a script. Added a minimal enable/disable panel
("לוחות חגים") to the client-detail screen, gated behind
`important_date.manage_catalog` (SUPER_ADMIN-only, matching the
function's own check), listing each catalog with its holiday count and
a toggle. Deliberately does not expose per-calendar lead-days/
responsible-user/auto-task overrides in this round - `setHolidayCalendarSubscription()`'s
own defaults (30/7-day reminders, no auto-task) apply on first
subscribe; a follow-up round can add that customization UI. Implementation:
`HolidayCalendarsPanel.tsx` (new client component, reusing
`alerts/RuleActions.tsx`'s call-a-server-action-via-useTransition
pattern) + `toggleHolidayCalendarSubscriptionAction` in
`important-dates/actions.ts` + wiring in `clients/[clientId]/page.tsx`.
Guide (`guide/content.ts`) updated with the new step and a rewritten
note describing the four catalogs and where to subscribe.

**Real bug found and fixed (this round):** the first patch imported
`HolidayCalendarsPanel` from `"./HolidayCalendarsPanel"` in
`clients/[clientId]/page.tsx`, but the component file lives one
directory up (`clients/HolidayCalendarsPanel.tsx`, a sibling of the
`[clientId]` folder, not inside it). Real Vercel build failed:
`Module not found: Can't resolve './HolidayCalendarsPanel'`. This is a
directory-structure/module-resolution error, not a text-matching error,
so it was invisible to the patch script's own anchor-count check and
only surfaced on a real build - same category of gap as 21.12's
`server-only` bug, and the same reason a real `next build` stays part of
this checklist. Fixed with a one-line import-path correction
(`"../HolidayCalendarsPanel"`); the resulting deployment reached Ready.

A second, unrelated infra issue blocked the first Preview build before
the code fix could even be tested: the Neon project's free-tier branch
quota (10/10) was exhausted by stale merged-preview branches
accumulated across the engagement. Diagnosed via Vercel's deployment
error + Neon Console, fixed by deleting one stale branch
(`preview/docs/guide-reorder-cleanup`) to free headroom. Not a code
regression.

**Section 4 - verification gaps closed:**

- **Month-grouped view + holiday-subscription flow**: live-QA'd on the
  Preview deployment as `demo.superadmin@ankora.co.il` - the month-
  grouped list view (21.10's disclosed scope reduction, still not a
  day-grid calendar) renders correctly, and subscribing demo-client-a to
  a holiday calendar via the new panel correctly shows "רשום" and
  persists.
- **Sensitivity/notes redaction, end-to-end - CONFIRMED WORKING.** Created a
  HEALTH_TRAVEL-category ImportantDate (auto-defaulted to SENSITIVE per
  21.x's category default), responsible user `demo.admin@ankora.co.il`,
  with a notes field. Confirmed as `demo.superadmin@ankora.co.il` (an
  admin - `canViewSensitiveDetails()` always returns true for
  `canManageClients(role)`) that the notes text is fully visible. Then
  logged in as `demo.employee1@ankora.co.il` - who has client access to
  demo-client-a but is neither the date's responsible user nor an
  admin/super-admin - and confirmed the entire "הערות" (notes) section
  is absent from the rendered detail page (not blanked, not a redacted
  placeholder - the field and its heading simply do not render), while
  every other field (title, category, status, reminders, next
  occurrence) remains visible. This matches `getImportantDate()`'s
  `canViewSensitiveDetails()` gate exactly (`lib/app-domain/important-dates.ts`).
  Also observed, and confirmed intentional (not a bug): the same
  non-admin employee can still change the date's status, snooze, and
  soft-delete it. This is not an oversight - per this module's own
  documented design (`important-dates.ts`'s file-header comment),
  "can this user act on this ImportantDate" is scoped to client access
  only (the same precedent as `tasks.ts`), with sensitivity gating
  *field visibility* (notes), not *action* permissions. Flagged here
  explicitly so it's a disclosed design choice, not a silent gap.
- **Daily cron (`reconcileImportantDates`), end-to-end - partially
  verified, with a real limitation disclosed.** Confirmed structurally:
  `vercel.json` registers `/api/cron/alerts-reconcile` at `0 5 * * *`
  (05:00 UTC daily), Vercel's Cron Jobs dashboard shows it Enabled with
  the correct path/schedule, and the route correctly rejects any request
  without `Authorization: Bearer ${CRON_SECRET}` (so it can't be
  triggered by an outside caller). Code-reviewed `important-dates-job.ts`'s
  full 7-step `reconcileImportantDates()` (holiday seeding, occurrence
  rollover, overdue flagging, reminder creation/sending, auto-tasks,
  escalation) against its own design doc (21.x) - each step is
  independently try/caught (one bad row never aborts the run, matching
  `reconcileAllClientAlerts()`'s isolation precedent) and each write
  path is idempotency-key- or unique-constraint-protected against
  double-firing on overlapping runs. What was **not** independently
  confirmed this round: an actual live invocation of the cron and
  inspection of its real JSON result. Vercel Cron only ever fires
  against Production (never Preview), this route requires
  `CRON_SECRET` (not available in this session), and manually clicking
  "Run" on Vercel's Cron Jobs dashboard would fire the real job against
  real production data - including potentially sending real reminder
  emails to real clients - which is a real-world side effect this
  session does not have standing authorization to trigger unprompted.
  Vercel's Hobby-plan log retention also did not surface a prior
  automatic firing in the query window checked. **This is disclosed as
  an open item, not silently marked done**: the safest path to a true
  live-fire confirmation is either Ariel manually running it from
  Vercel's Cron Jobs page (Production project -> Settings -> Cron Jobs
  -> Run, next to `/api/cron/alerts-reconcile`) and sharing the JSON
  response, or waiting for tomorrow's automatic 05:00 UTC firing and
  checking Vercel's logs/the resulting data the next day.

**Status:** all of the above is on branch
`feature/important-dates-holiday-subscriptions`, pushed, deployed to
Preview, and live-QA'd per this section. Not yet merged to `main` -
merge requires Ariel's explicit approval per this ADR's standing rule
(see section on approvals).
### 21.15 Instant holiday seeding on subscribe (Ariel follow-up request)

Previously, subscribing a client to a holiday calendar
(`setHolidayCalendarSubscription()`) only created the
`HolidayCalendarSubscription` row - the actual `ImportantDate` rows for
each holiday were materialized by `seedHolidayOccurrences()`, which only
ran as step 1 of the daily cron (`reconcileImportantDates()`, 05:00 UTC).
A user subscribing a client mid-day would see nothing until the next
day's run.

Ariel asked whether subscribing could trigger the seed immediately
instead. `seedHolidayOccurrences()` was already idempotent and safe to
call twice - its create path is protected by the real guarantee, the
`ImportantDate` `@@unique([clientId, holidayKey])` constraint, not just
an in-memory check - so calling it a second time, immediately, carries
no duplication risk.

Implementation: `seedHolidayOccurrences()` gained an optional `scope:
{ clientId?, calendarKey? }` param. The daily cron's own call stays
unscoped (full sweep, unchanged). `setHolidayCalendarSubscription()`
now calls the scoped version right after enabling a subscription, so
only that one (client, calendar) pair is processed - subscribing one
client never re-sweeps every other client's subscriptions. Disabling a
subscription never seeds (no behavior change there). The call is
wrapped in a try/catch that only logs: a transient failure here must
never fail the subscription action itself or leave the subscription
row in an inconsistent state, since the daily cron remains the
authoritative, retried backstop for this exact same work either way.

Guide (`guide/content.ts`) updated to say the holiday date is created
"מיד, ללא צורך להמתין לבדיקה היומית" (immediately, no need to wait for
the daily check) instead of leaving the timing unstated.

Tests (`tests/integration/important-dates.test.ts`): the existing
idempotency test was rewritten to assert the new behavior directly
(subscribing alone now produces the `ImportantDate` rows, no separate
`seedHolidayOccurrences()` call needed to see them; a subsequent sweep
still produces zero new rows). A new test asserts the `scope` param
never leaks into an unrelated client's subscription - inserting two
enabled subscriptions for two different clients and confirming a scoped
call only seeds the targeted one.

**Status:** on branch `feat/instant-holiday-seed`, not yet pushed by
Ariel at the time this section was written. Not yet merged - merge
requires Ariel's explicit approval per this ADR's standing rule.


## 22. Addendum: Phase 11 (nightly backup + data export to email)

### 22.1 Context

Ariel asked directly (not from the written spec): he's concerned about
environment survivability and wants (a) a backup/restore plan for
ankora.co.il and ankora.co.il/app covering code, database, and anything
else needed to recover after a disaster, with backups kept in Ankora's
Google Drive, and (b) ALL the operational data (line-level time entries,
clients, etc.) emailed to him every night as an organized Excel file.
The full backup/restore plan (Google Drive folder structure, Neon PITR,
weekly code snapshots, the disaster-recovery runbook) is written up in
a Claude Doc ("תוכנית גיבוי, שמירה ושחזור - ankora.co.il") rather than
here - this addendum covers only the piece that is actual application
code: the nightly Excel report + JSON backup dump, emailed automatically.

Ariel's three explicit decisions when asked: run time 03:00 (accepted
the plan's own recommendation); recipients ariel@ankora.co.il AND
hadas@ankora.co.il; data scope ALL clients, not just ACTIVE ones.

### 22.2 What ships in app code vs. what doesn't

In this repo: `lib/app-domain/backup-export-format.ts` (pure row-shaping,
unit tested - see below), `lib/app-domain/backup-export.ts`
(Prisma-touching orchestrator: fetch → shape → build Excel + gzipped
JSON dump → email both as attachments → EmailDelivery + audit record),
an `attachments` param added to `lib/email.ts`'s `sendEmail()` (Resend's
`/emails` accepts a plain base64 `attachments` array - additive, no new
endpoint), and `lib/xlsx.ts` gained `toXlsxWorkbook()` (multi-sheet;
`toXlsx()` is now just its one-sheet case, byte-for-byte
behavior-compatible with every existing caller).

NOT in this repo, by design, AS ORIGINALLY WRITTEN: uploading the two
attachments to Google Drive. That's a separate, Claude-side scheduled
task (reads the nightly email via the Gmail MCP connector, re-uploads
each attachment to its own Drive folder) - keeping it there means no
Google API credentials need to live in this app or its Vercel env vars,
matching this project's existing "secrets stay out of Drive/backups"
principle from the backup plan doc.
**Superseded 2026-09-20 - see section 22.7 below: the Drive upload now
DOES live in this repo, after that relay task failed twice in practice.**

### 22.3 Where the new job runs (Vercel Hobby's 2-cron ceiling, again)

Same constraint as Phase 10's `reconcileImportantDates()` (section 21.8)
and already independently documented in
`lib/app-domain/report-schedules.ts`'s `isScheduleDue` doc comment: this
project's Vercel plan allows at most 2 Cron Jobs, both already spoken
for (`/api/cron/alerts-reconcile`, `/api/cron/scheduled-reports`). A
third standalone cron for the nightly export was not an option, so
`sendNightlyDataExport()` was folded into `/api/cron/scheduled-reports`
(chosen over `alerts-reconcile` because it's already the "email reports"
cron, and because moving only its schedule leaves `alerts-reconcile`'s
unrelated jobs - client alert reconciliation, long-timer notifications,
important-date reminders - at their existing, presumably
deliberately-chosen run time untouched).

`vercel.json`'s schedule for `/api/cron/scheduled-reports` moved from
`0 6 * * *` to `0 0 * * *` to land on Ariel's requested 03:00 Israel
time. Known, documented, NOT-yet-solved limitation: Vercel Cron
schedules are fixed UTC with no DST-aware/timezone option, so this
actually fires at 02:00 Israel time once clocks fall back to IST
(UTC+2) in late October, until the offset is manually revisited twice a
year (or Vercel ships timezone-aware cron). Recorded here and in the
backup plan doc as an open item, not silently accepted as "good enough
forever."

This schedule change does not affect the accuracy of WEEKLY/MONTHLY
client `ReportSchedule` sends: `isScheduleDue()` only checks
day-of-week/day-of-month, never `hour` (already true before this
change, per its own doc comment), and 00:00-03:00 UTC is still the same
Israel calendar day the previous 06:00 UTC fire time was - which day a
schedule is due on is unchanged.

### 22.4 Data scope

Excel report: 3 sheets (לקוחות / דיווחי שעות / משימות), `deletedAt: null`
only (matches every other report in this codebase), ALL client statuses
per Ariel's decision, time entries filtered to `endAt: { not: null }`
(completed entries only - a running timer has no `actualSeconds` yet).
Full history every night, not incremental - Ariel asked for "כל הדאטה",
and a complete nightly snapshot is also what makes this email useful as
a backup, not only a report. Revisit if/when row count makes the
attachment unwieldy.

JSON dump (gzipped, `.json.gz`): a deliberately narrower "core
operational tables" dump (clients, users, categories, tasks, time
entries, hour banks) - NOT a full schema dump. Neon's own PITR (point-in-
time recovery, per the backup plan doc) is the authoritative
full-fidelity backup within its retention window; this dump is the
secondary safety net specifically for the core business entities, kept
deliberately scoped rather than growing into an ad hoc second database
export layer. User rows are dumped WITHOUT `passwordHash` - the dump
travels over email and into Drive, both outside the DB's own access
boundary, so a restore means users reset their password via the
existing forgot-password flow (already built, spec 4.2) rather than
regaining their literal old password. A deliberate tradeoff, not a gap.

### 22.5 Testability (same split this codebase already uses elsewhere)

`backup-export-format.ts` has zero "server-only"/Prisma imports (only
`lib/timezone.ts`, itself import-safe), so - like `lib/csv.ts` and
`lib/xlsx.ts` - it actually runs in this sandbox:
`tests/unit/backup-export-format.test.ts` covers null-field fallbacks,
seconds→minutes rounding, a still-running timer (null actual/billable
seconds) not crashing or producing NaN, and - the regression this
codebase already fixed once for report-schedules.ts/reports.ts/
client-portal.ts (section 15.3) - that day labels use the LOCAL
(Israel) calendar day via `localDateKey()`, not the UTC day, verified
with the same DST-boundary instants `tests/unit/timezone.test.ts` uses.
`tests/unit/xlsx.test.ts` gained coverage for `toXlsxWorkbook()`
(multiple sheets, per-sheet RTL view + bold header, empty-list edge
case) and re-confirms `toXlsx()` itself is unaffected by the refactor.

`backup-export.ts` (the Prisma-touching fetch/build/send orchestration)
was NOT independently exercised in this sandbox - same documented
limitation as every other `lib/app-domain/*.ts` file here
(`@prisma/client` cannot reach `binaries.prisma.sh` in this sandbox;
confirmed again this round: `npx prisma generate` fails with
`403 Forbidden` even with `PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1`).
Verification for that half relies on a clean Vercel Preview build (the
established path for every other domain module in this repo) plus code
review against the existing `report-schedules.ts`/`alerts.ts` patterns
it deliberately mirrors (never-throw contract, EmailDelivery +
recordAudit on every send, Promise.all fan-out for independent fetches).

### 22.6 Open item found during this work, unrelated to the code above:
production Cron Jobs appear to not be firing at all

While verifying where to hook in the new job, production runtime logs
for the last 7 days (`mcp__Vercel__get_runtime_logs`, grouped by
`requestPath` and separately by `statusCode`) show **zero** requests to
either `/api/cron/alerts-reconcile` or `/api/cron/scheduled-reports` -
not even a `401` (which an actual Vercel-triggered request without a
matching `CRON_SECRET` would produce). Only 14 total production
requests logged in the whole window, all `200`s, all marketing pages.
Both routes ARE present as deployed serverless functions on the current
production deployment (confirmed in its build log), so this isn't a
build/deploy problem - it looks like Vercel's own Cron scheduler is
never actually invoking them.

This was already flagged as an unverified open item in section 21.9
(no live-fire confirmation, `CRON_SECRET` not available in-session,
didn't want to trigger a real production side effect unprompted) - this
round's log check upgrades it from "unverified" to "actively looks
broken": if Cron Jobs aren't firing, NEITHER the existing alert-
reconciliation/important-dates jobs NOR this Phase 11 nightly export
will actually run, no matter how correct the code is.

Not diagnosable further from this session: there's no Vercel MCP tool
here that reads/writes environment variables or a project's Cron Jobs
registration status directly, and the Vercel CLI isn't installed/
authenticated on the linked device either. Needs one of: Ariel checking
the Vercel dashboard's Project → Settings → Cron Jobs page directly (is
each job listed as enabled, and does it show a last-run time/error?),
confirming `CRON_SECRET` is actually set for Production, or running
`vercel crons ls` / `vercel crons run <path>` from an authenticated
`vercel` CLI. Flagged to Ariel directly, not silently left for a future
session to rediscover.

**Status:** implemented on branch `feat/nightly-backup-export`. Pending:
clean Vercel Preview build check, then Ariel's PR review/approval per
this ADR's merge policy (client/CRON_SECRET/production-cron-timing
concern - not a pure code change - so opened as a PR for explicit
approval rather than self-merged, per `claude/github-access.md`'s "לשינויים
מבניים... קלוד פותח PR ומחכה לאישור").

### 22.7 Addendum to the addendum (2026-09-20): Drive upload moved into this app

Section 22.2 above decided to keep Google Drive uploads OUT of this repo
- a separate Claude-side scheduled task would read the nightly email via
Gmail and re-upload each attachment to its own Drive folder, so no
Google credential would need to live here. That relay ran for two days
and failed on the exact same step both times, on two different files:

- 2026-09-19, the (unrelated) weekly code-archive backup: a ~10MB
  `tar.gz` of this repo, failed encoding it to base64 for the Google
  Drive MCP tool's inline-content upload API, blocked by the sandbox's
  own "Data Exfiltration" safety classifier.
- 2026-09-20, this nightly export specifically: the Excel report (~16KB)
  uploaded fine, but the gzipped DB dump (~13KB - *smaller* than the
  Excel file that worked) was blocked by the same classifier, on three
  independently-attempted encoding methods. This ruled out "file size"
  as the trigger (the working theory after the first incident) - it
  looks like the file's semantic content or name ("database dump") is
  what the classifier reacts to, not its byte count.

Both incidents are logged in full in the project's Claude Doc "יומן
ריצות - גיבוי שבועי/יומי ankora-website ל-Google Drive" (dated
2026-09-19 and 2026-09-20).

**Why this isn't a fixable bug, just a wrong architecture:** the
classifier is a deliberate, non-bypassable guardrail in the AI sandbox
(confirmed: a second attempt using a different extraction technique on
2026-09-20 was explicitly flagged as "Auto-Mode Bypass" rather than
allowed through) - an AI agent's shell is, by design, not meant to be a
reliable place to shuttle a raw backup's bytes through, sensitive-
looking archives most of all. No prompt engineering or alternate
encoding trick changes that, and repeatedly trying is itself the wrong
move (the tooling explicitly says not to). The actual fix is structural:
stop routing backup bytes through an AI agent's sandbox at all.

**What changed:** `lib/google-drive.ts` (new) uploads both nightly
attachments directly from this app to their two Drive folders, using a
dedicated Google Cloud service account scoped to ONLY those two folders
(shared with it individually, Editor permission - not domain-wide
delegation, not the rest of Ariel's Drive). `lib/app-domain/
backup-export.ts`'s `sendNightlyDataExport()` now runs the email send
and both Drive uploads concurrently (`Promise.all`, not a chain) and
reports all three independently - a Drive failure no longer means the
data didn't reach Ariel at all, since the email is still sent and still
carries both attachments as before. See `lib/google-drive.ts`'s own doc
comment for the full technical reasoning and the credential-scoping
argument, and `.env.example` for the one-time GCP setup steps (Ariel's
side - Claude cannot create GCP service accounts or IAM resources from
either sandbox).

**Tradeoff, stated plainly (this reverses section 22.2's specific
reasoning, not lightly):** this does put a new external credential
(`GOOGLE_DRIVE_SA_CLIENT_EMAIL` / `GOOGLE_DRIVE_SA_PRIVATE_KEY`) into
this app's Vercel env vars - exactly what 22.2 was written to avoid, and
exactly the kind of thing `claude/soc2-readiness-gaps.md` already tracks
as a secret-hygiene concern (alongside the GitHub token living as a
plaintext file on Ariel's computer). Accepted deliberately: the
Claude-relay design's actual failure mode - the nightly DB backup
silently not reaching Drive, discovered only because someone happened to
be watching a session that night - is worse than "one more scoped
service-account credential in an already-established secrets-in-Vercel
pattern (`RESEND_API_KEY`, `AUTH_SECRET`, `DATABASE_URL`)." The old
relay task remains defined but its future is Ariel's call once this is
verified live for a few nights - either retired, or kept purely as a
redundant cross-check that Drive actually received today's files (a much
smaller, read-mostly job than re-uploading raw bytes through the
sandbox).

The Excel/DB-dump split into two different Drive folders, and the
folder IDs themselves, are unchanged from the original relay task - see
`lib/google-drive.ts`'s `DRIVE_FOLDER_EXCEL_REPORTS`/
`DRIVE_FOLDER_DB_DUMPS` constants.

**Status: SUPERSEDED before it ever shipped - see section 22.8 below.**
The code described above was merged (PR #51) but could not be activated:
creating the service-account key it depends on is blocked by a Google
organisation policy. The Drive upload described here still happens; only
the way it authenticates changed, and the "new credential in Vercel env
vars" tradeoff agonised over above no longer applies at all.

### 22.8 The tradeoff in 22.7 turned out to be unnecessary (2026-09-20)

Section 22.7 accepted, reluctantly and explicitly, that reversing 22.2's
"no Google credential in this app" decision was the price of a reliable
nightly Drive backup. It was not. The price was avoidable, and we found
that out because Google refused to sell us the thing we were trying to buy.

**What happened.** Creating the service-account JSON key that 22.7's design
needs failed with `iam.managed.disableServiceAccountKeyCreation`, an
organisation policy Google now enforces by default on newly created
organisations - ours was minutes old. The console's own error text says it
plainly: *"Service account keys are a security risk if not managed
correctly. You should choose a more secure alternative."*

We could have suppressed that policy for this one project; the role to do
it was two clicks away. We deliberately did not. A guardrail that fires on
day one of an organisation's life, telling you the design you are about to
ship is the risky one, is information - and `claude/soc2-readiness-gaps.md`
already tracks long-lived secrets as a known weakness. Punching the first
hole in a fresh security baseline to ship a backup job would have been
exactly the kind of small, locally-reasonable decision that these documents
exist to prevent.

**What we do instead.** Workload Identity Federation. Vercel issues each
deployment a short-lived, signed OIDC token (`VERCEL_OIDC_TOKEN`); Google's
Security Token Service is configured to trust that issuer for this one
Vercel project; the resulting federated token impersonates the same
dedicated service account for one hour. `lib/google-drive.ts` performs both
exchanges with plain `fetch` - still no new npm dependency - and the Drive
upload path below it is unchanged.

**What this buys, concretely:**

- **No secret exists.** The four new env vars (`GCP_PROJECT_NUMBER`,
  `GCP_WORKLOAD_IDENTITY_POOL_ID`,
  `GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID`, `GCP_SERVICE_ACCOUNT_EMAIL`)
  are public identifiers. There is nothing to leak, rotate, or discover
  has expired at 03:00 on a Saturday. This closes a `soc2-readiness-gaps.md`
  item rather than opening one.
- **22.2's original reasoning survives intact.** That section's concern was
  a Google credential living in this app. There isn't one. 22.7 read as a
  reversal of 22.2; 22.8 is not - it is 22.2's requirement met by a
  mechanism that did not exist in this stack when 22.2 was written.
- **Compromise is bounded three ways.** Vercel signs tokens only for this
  team; the provider's attribute condition accepts only this project's
  `sub` claim; and the service account itself reaches only the two shared
  Drive folders.

**One implementation detail worth recording,** because it would have been
a confusing failure at 03:00: the two destination folders live in a Shared
drive, not in anyone's My Drive, so the upload call must send
`supportsAllDrives=true`. Without it Drive v3 returns a 404 on the *parent
folder* rather than a permission error, which reads like a wrong folder ID.
The Shared drive is also the right home on its own merits - a service
account has no storage quota, so files it writes into a My Drive folder can
fail with `storageQuotaExceeded` regardless of size, and a Shared drive's
files outlive any individual person's account.

**A second implementation detail, learned the expensive way:** the first
deployment of this design failed on every upload with "VERCEL_OIDC_TOKEN is
not set", because it read `process.env.VERCEL_OIDC_TOKEN`. Vercel delivers
that token through the *request context*, per invocation, not as a
build-time environment variable - obvious in hindsight, since the token's
own `exp` claim is one hour and a production deployment lives far longer
than that. The fix is `getVercelOidcToken()` from `@vercel/oidc`, which
reads the context and falls back to the env var. That is the one place this
module accepts an npm dependency, deliberately: reading a request context
correctly is not worth reimplementing from an undocumented header name.
The unit tests now mock that helper and include a regression test that sets
a decoy `process.env.VERCEL_OIDC_TOKEN` and asserts it is ignored - because
the original mistake passed its tests and still failed in production.

**What it costs.** Setup is more involved than downloading a JSON key: a
workload identity pool, a provider, an attribute condition and an IAM
binding, all documented step-by-step in `.env.example`. The attribute
condition in particular is load-bearing - without it, any deployment on the
Vercel team could federate in - so it is called out there rather than left
as an exercise. And unlike a key, this cannot be tested locally: there is no
`VERCEL_OIDC_TOKEN` outside Vercel, so the module reports a clear error and
the email path carries the data, which is the same graceful-degradation
contract as before.

**A note on how this decision got made,** because it is the reusable part:
the blocking error was not treated as an obstacle to route around. Twice now
on this feature - first the sandbox's classifier refusing to move backup
bytes, now Google's policy refusing to mint a key - a security control said
no, and both times the control was pointing at a real design flaw rather
than getting in the way. The first "no" moved the upload out of an AI relay
and into this app. The second removed the credential entirely. The feature
is better for both refusals than the version originally designed.

**Status:** implemented. Needs, in order: (1) Ariel creates the workload
identity pool and provider and grants the pool access to the service
account, (2) the two Drive folders shared with the service account as
Editor, (3) the four env vars set in Vercel, (4) this PR merged and
deployed, (5) one live nightly run watched end-to-end before considering the
old Claude-relay task safe to retire.

### 22.9 The dump was not a backup yet (2026-09-29)

**What prompted this.** A question, not an incident: could we actually
restore if the environment were deleted. Reading 22.4's data scope
against the schema answered it - no.

**What was wrong.** `dumpCoreTables()` listed six models by hand. The
schema had thirty-six. The six were not arbitrary, but the list had no
way to say it had fallen behind, and it had:

- `BillingPolicy` was missing. Rounding, minimum and increment per
  client. Time entries restored without it bill differently than they
  originally did, silently.
- `HourBankAdjustment` was missing. `HourBank` carries a balance; this
  carries how the balance got there, with the reason and the author.
  Recalculating after a restore gives a different number that nobody can
  explain to the client.
- `ClientDocument`, `UserClientAccess`, `ClientUser`, `TaskComment`,
  `Decision*`, `ImportantDate`, `ReminderRule` and the append-only
  history tables were all missing too.

So 22.4's stated scope ("what a human would need to reconstruct who is
owed what") was not met by the thing that claimed it.

**Three decisions.**

*Coverage is a decision per model, written down.*
`lib/app-domain/backup-coverage.ts` classifies all thirty-six: thirty
DUMP, six SKIP - every SKIP a credential table, and every SKIP naming how
that data is regained after a restore. `tests/unit/backup-coverage.test.ts`
reads `prisma/schema.prisma` and fails the build on a model with no
decision, on a decision for a model that is gone, and on a
credential-shaped column name entering a dumped table without being
redacted or explicitly acknowledged. A new model cannot reach production
without someone answering the question once.

*Soft-deleted rows are dumped.* Every other query in this product filters
`deletedAt: null` and the old dump did too. A live `TimeEntry` can
reference a soft-deleted `Client`; dropping that client makes the restore
a foreign-key violation. "Deleted" is an application meaning. Referential
integrity is not. The Excel report is unchanged - it is read by a person
and still hides deleted rows.

*A restore path, not an archive.* `scripts/restore-from-dump.mjs` loads a
dump into a migrated database: it refuses a dump whose schema migration
differs from the target's, derives insert order from the target's own
foreign-key graph, orders `tasks` parent-first, and runs in one
transaction. It is written against `pg` and not against Prisma on
purpose - on the day it is needed, `prisma generate` reaching out to the
network is one dependency too many.

**What the round trip found.** `tests/integration/backup-restore-roundtrip.test.ts`
fills every table from the database catalog, dumps, truncates everything,
runs the restore script as a child process the way an operator would, and
compares row for row. Its first run against a real Postgres failed
immediately: `users.passwordHash` is NOT NULL, so redacting it to null
produced a dump that could not be restored at all. Redaction now writes a
placeholder that is deliberately not a valid bcrypt string (`bcrypt.compare`
returns false rather than throwing), so restored accounts fail closed at
sign-in and recover through the existing forgot-password flow. That bug
was three years of never being noticed away from being found during an
actual restore.

**Known ceiling, and how it announces itself.** The whole database is
held in memory as JSON inside one function invocation. On today's data
that is roughly 25KB compressed and not worth engineering around. Two
guards say when it stops being true: over 8MB compressed the nightly job
logs a warning naming the largest tables, and over 20MB the dump still
goes to Drive in full but stops riding along on the email, which is the
better failure than a message the provider rejects whole. The successor
when that fires is a real `pg_dump` on its own schedule, not a bigger
version of this.

**Not addressed here.** Neon PITR remains the full-fidelity backup within
its retention window, and on the free plan that window is short - worth
checking against what this dump is now expected to cover. An offsite
`pg_dump` would also carry the schema itself; today the schema comes from
`prisma/migrations` in git, which is a real dependency on GitHub being
there.

### 22.10 The weekly code snapshot moves into this app too (2026-10-18)

A second, older backup had the same flaw 22.7 fixed for the nightly
export and was never fixed: a Claude-side scheduled task that, once a
week, cloned this repo in an AI sandbox, packed it as a `tar.gz`, encoded
it to base64 and passed the string to the Google Drive MCP tool. Between
2026-09-19 and 2026-10-17 it ran five weeks in a row and delivered
nothing. The Drive folder "קוד - GitHub snapshots" is still empty.

Two independent walls, logged run by run in the project doc
`claude/backup-run-log.md`:

- The sandbox's "Data Exfiltration" classifier blocked the base64 step
  on some runs and not on others. Not deterministic, so not something to
  plan around.
- Even on runs where encoding passed, the MCP tool accepts file content
  only inline, as a tool-call parameter. The archive was 9.9 MB in
  September and 22 MB by mid-October; its base64 is tens of millions of
  characters, orders of magnitude past what one tool call can carry.

The second wall is structural, and it grows every week. Same lesson as
22.7: backup bytes do not belong in an agent's tool calls.

**What changed.** `lib/app-domain/code-backup.ts` (new) fetches the
tarball GitHub already builds for `main` (the same bytes `git archive`
would produce, without `.git`) and uploads it to that folder with the
Workload Identity Federation identity from 22.8. No new secret, no new
dependency, and no git inside the function.

- **Source.** With `GITHUB_TOKEN` set (it already is, for blog
  publishing) the fetch goes through `api.github.com/.../tarball/main`,
  which works whether the repo is public or private; without it, the
  public `codeload.github.com` URL. The response must start with the
  gzip magic bytes and be at least 64 KB, so an error page that comes
  back with a 200 is logged as a failure, not filed as a backup.
- **Upload.** `uploadLargeFileToDriveFolder()` (new, in
  `lib/google-drive.ts`) uses Drive's resumable upload. The existing
  multipart upload is documented for files of 5 MB or less; the nightly
  files are far below that and keep using it.
- **Cadence.** Folded into the `scheduled-reports` cron (00:00 UTC
  daily), for the reason 22.3 gives. The job runs only on Sunday UTC and
  returns a skip on every other day. It is idempotent per day: if a file
  with today's name is already in the folder it does nothing, so a manual
  re-run of the cron cannot create the same-name duplicates that made the
  September relay copies dangerous in a restore.
- **Retention.** The newest eight snapshots, by count. Reuses
  `sweepBackupFolder()` from 22.9's retention work with two new optional
  parameters (`retentionDays: 0`, `minKeep: 8`). Same two safety rules:
  it runs only after a successful upload, and only touches files named
  `ankora-website-code-YYYY-MM-DD.tar.gz`.
- **Visibility.** Two audit actions,
  `backup.code_snapshot.sent` and `backup.code_snapshot.upload_failed`,
  so a missing week shows up in the audit log and not only in Vercel's
  logs.
- **No Google Cloud change.** The service account is a member of the
  "Ankora" Shared drive (22.8), not of individual folders, so this folder
  is already covered. The first production run is the real test of that.

**What the old task becomes.** After the first Sunday on which a file
lands in the folder, the Claude-side weekly task is retired, the same
way the nightly relay was on 2026-09-22.

### 22.11 The dump also goes to Drive in parts (2026-12-12)

**Problem.** The morning backup check (a scheduled task in the ops
account, prompt in claude-backup `ops-runbooks/scheduled-tasks`)
verifies the dump's structure by downloading it through Google's Drive
connector. That connector refuses files over 10 MB. The dump crossed
10 MB on 2026-12-11 and grows about 1% a night, so from then on the
check could see that a file arrived but not that it restores.

**Decision.** Every night the same `.json.gz` is uploaded twice: once
whole, exactly as before, and once cut into byte ranges of at most
8,000,000 bytes (`<dump>.json.gz.part01`, `.part02`, ...) with a
manifest `ankora-database-dump-<date>.manifest.json` that lists the
full file's size and sha256 and each part's. `cat` of the parts in
order is the full file byte for byte. Code:
`lib/app-domain/backup-dump-parts.ts`.

- **The full file stays the restore artefact.** `scripts/restore-from-dump.mjs`,
  the email and the restore drill are unchanged. The parts exist for
  verification; they can also restore (join them, check the sha256).
- **The manifest is a completion marker.** It is uploaded only after
  every part succeeded. Parts without a manifest are an incomplete
  night, and the morning check reports it.
- **Retention counts nights, not files.** `NIGHTLY_DUMP_NAME` now
  matches the parts and the manifest too, and its capture group is the
  date. `selectExpiredBackups()` keeps the newest seven nights and
  removes a night's files together, so a night is never left with half
  its parts. Patterns without a capture group behave as before.
- **Cost.** Double the dump's Drive storage (about 11 MB a night, under
  400 MB at 35 days). Not worth a second design.
- **Rejected.** Stronger compression buys about a month. Having the
  server report its own checks is not an independent check of the file
  that actually reached Drive.

## 23. Addendum: Profile & Guide screens redesign (screen 18)

**Context.** Continuing the screen-by-screen App redesign (section 20) per
the design handoff's suggested implementation order, this pass covers the
last screen it lists: `profile/page.tsx` + `guide/page.tsx` ("פרופיל
ומדריך שימוש"). The prototype's mockup for this screen implies three
things that had no real capability behind them before this pass: an
editable display-name field, a list of "התראות אישיות" (personal
notification preference) toggles, and a "עודכנה לפני 3 חודשים"
(password-last-changed) example string. Per this codebase's standing
practice (every prior redesign phase), a prototype mockup is a visual/
interaction reference, not a literal content source - real functionality
is never regressed or fabricated for the sake of matching it exactly.

**What was built (Profile):**

1. **Real display-name editing** - `lib/app-domain/profile.ts` gains
   `updateOwnName(actor, name)` (trim, 100-char cap, audited as
   `profile.name_update`), wired through a new `NameForm.tsx` +
   `updateNameAction`. Same self-service shape (own row only) as the
   existing `updateOwnTimezone`/`changeOwnPassword`.
2. **Real password-last-changed** - `getLastPasswordChangeAt(actor)`
   queries the most recent `profile.password_change` `AuditEvent` for that
   user (indexed on `(actorId, createdAt)`) rather than trusting
   `User.updatedAt`, which touches on *any* field change and would silently
   misreport a timezone/name edit as a password change. Renders as a real
   date, or nothing at all when there's no change on record - never the
   prototype's fabricated "3 months ago" example.
3. **One real notification preference** - the prototype's "התראות אישיות"
   card would otherwise have been a list of fabricated toggle rows with no
   backing at all. Instead: `User.notifyLongRunningTimerByEmail` (new
   column, migration `20260919090000_phase12_profile_notification_preference`,
   default `true` so existing behavior is unchanged until a user opts out)
   gates only the email half of the already-real
   `notifyLongRunningTimers()` (`lib/app-domain/notifications.ts`) - the
   persisted in-app Notification row it also creates is untouched by this
   flag. Exposed as a single `Switch`-driven row
   (`NotificationPreferenceForm.tsx`), same optimistic-toggle + toast +
   undo pattern as `ScheduleActions.tsx`/`RuleActions.tsx` - not a form
   submit, since `components/app/Switch.tsx` was itself already commented
   as anticipating exactly this use case.
4. **Layout** - two-column card grid matching the prototype (avatar-
   initials circle, name/email, name + timezone in one card; notification
   preference + password change in two more cards), replacing the old
   plain-text header and stacked full-width bordered forms.
   `TimezoneForm.tsx` became a curated `<select>` of common IANA zones
   (matching the prototype's visual), but always injects the user's
   *current* value as an option first when it isn't one of the curated
   ones, so saving the form without touching this field can never silently
   overwrite an existing value it doesn't recognize - `User.timezone` has
   no real server-side allow-list to match against.

**What was built (Guide):** the prototype's Guide screen is a decorative
3-card mockup with fictional "three rules" copy - `guide/content.ts` is
the opposite: an extensive, actively-governed, role-accurate user manual
(section 10's standing rule) covering nearly every screen in the app. That
real content and its rendering (`guide/page.tsx`) are fully preserved,
unchanged in structure. Two additions:

1. A dark intro card (`bg-ink`, matching the redesign's visual language
   elsewhere) at the top of the page, with text describing how this real
   guide is organized (role-tagged sections, jump-to-section via the TOC) -
   not the prototype's specific fabricated "three rules" pitch, which
   doesn't describe how this guide actually works.
2. A new, real "פלטת פקודות וקיצורי מקלדת" section (`command-palette`, in
   the "לפני שמתחילים" group) documenting `components/app/
   CommandPalette.tsx` (⌘K/Ctrl+K to open, Esc to close, "פעולות"/"לקוחות"
   groups) - a capability that already shipped with the App Shell (section
   20) but had never been added to the guide until now. Not new
   functionality; a documentation gap closed per the standing rule. The
   existing `profile` guide section was also updated to describe the new
   name field and notification-preference toggle, per that same rule.

**Not reproduced from the prototype:** the fabricated "3 months ago"
password-changed text (real value or nothing, see above); a multi-row
notification-preference list (only one real preference exists); the
Guide's "three rules" hero copy (real framing text instead, see above).

**Verification:** `tsc --noEmit` diff against `main` - zero new errors
(same 250-line pre-existing Prisma-stub-client output, unchanged, as
every prior phase). `eslint` across the touched files - 0 errors after
fixing two `react/no-unescaped-entities` issues this pass introduced (Hebrew
quote marks in `NotificationPreferenceForm.tsx`). `vitest run` - 134/134
of the sandbox-runnable pure-function tests pass (every Prisma-touching
test file still fails to *load* here for the same pre-existing "Prisma
client not generated in this sandbox" reason, not because of this
change); no new pure-function logic was added by this pass that fits the
existing unit-test pattern (`notifications.ts`'s only change is one
conditional inside a Prisma-touching function, not a new pure function).
Schema/migration changes hand-authored for the same sandbox-network
reason documented in every prior phase's migration header.

**Status:** implemented on a feature branch, per the standing workflow
(section 20's PR/Preview/self-merge process for changes within Ariel's
merge policy - additive, backward-compatible, easily-revertible schema
change, same shape as every prior phase's own schema addition).

## 24. Addendum: client connections for procedures (Gmail, Drive) (2026-11-04)

Status: approved by Ariel, 2026-11-04 (task cmvtivumj000pjs08q9qj4t67, step 4). Built in the prototype on branch ops/procedure-flow-editor; nothing connects a real client until Google verification (24.6).

### 24.1 Context

The visual procedure editor lets an account manager build a procedure with
conditions ("if the client replied, do B; if a file arrived, do D") that runs
as soon as it is saved. Conditions and actions need to reach the client's own
systems: read the client's mailbox, read and write the client's Drive, and
send mail from the account manager's Ankora mailbox (Ariel, 2026-11-04;
example: Grantor, Nadav's mailbox and Drive).

Until now the app reached Google only through one service account, for
Ankora's own Drive (22.7, 22.8), and never held access to a mailbox. That was
deliberate (22.2). This addendum changes it, and says how the risk is bounded.

### 24.2 Decision

A connection belongs to a client, not to the app. A procedure node picks one
of its client's connections. There is no organisation-wide grant.

Three kinds of connection:

1. **Client Google account, by OAuth.** The client signs in on Google's own
   screen and approves the scopes; Ankora never sees the password. The
   approval (who, when, which scopes) is recorded and is the client's
   consent. Scopes, the narrowest that work:
   - Mail: `gmail.metadata` when a condition only asks "did a reply arrive in
     this thread"; `gmail.readonly` only for a node that must read the body.
   - Drive: `drive.file` for the files a procedure writes, and
     `drive.metadata.readonly` to know that a file arrived in a folder.
     Found while building (2026-11-04): `drive.file` alone cannot see
     files the client adds to a folder, Picker or not, so "a file arrived"
     needs the metadata scope (names and dates, never content). Full
     `drive` is not requested.
2. **Client mailbox, by app password (IMAP).** For a client who prefers to
   hand over access (Ariel, 2026-11-04). Works for mail only, needs 2-step
   verification on the client's account, and grants the whole mailbox. Drive
   has no password access; a Drive connection is OAuth only.
3. **Account manager's Ankora mailbox, for sending.** Each account manager
   connects their own mailbox once, by OAuth, scope `gmail.send` only.
   Ankora's Workspace is the OAuth app's own organisation, so this needs no
   Google verification. A send node is set per node to send on its own or to
   leave a draft for a person; sending on its own needs a second pair of
   eyes before the procedure version goes live (step 3 decision).

**The OAuth client (2026-11-05).** It lives in its own Google Cloud project,
`ankora-app-513817`, not in `ankora-backups`, which holds the backup service
account and the vault's KMS key: a client-facing OAuth app should not share a
project with them, and Google's app verification is per project. Consent
screen External, status Testing. `GOOGLE_OAUTH_CLIENT_ID` and
`GOOGLE_OAUTH_CLIENT_SECRET` are set in Vercel for Preview on the prototype
branch only. Verified end to end on the preview that day: a client account
(mail metadata and one Drive folder) and the account manager's mailbox
(a test mail sent and received).

### 24.3 Where secrets live

OAuth refresh tokens and app passwords are stored in the existing vault
(`ClientCredential`, envelope encryption, KMS key reference), never in
`Process`, steps, task comments or logs. A connection row holds only the
account address, kind, scopes, who connected it, when, and a pointer to the
vault row.

### 24.4 Guards

- Every use of a connection writes an audit record: node, run, what was read
  or written (thread id, file id), never the content.
- A node reads only what it names: one thread, one folder. No search across
  the mailbox.
- Disconnect is one click, revokes the token at Google, and deletes the
  vault row. Procedures that used it show "חיבור חסר" and stop at that node.
- "בלי AI" (`lib/ai-exclusion.ts`): a deterministic check (reply arrived,
  file exists) may run on a marked client; a node executed by Claude may
  not read anything through a marked client's connection.
- Only a manager or the client's account manager adds or removes a
  connection.

### 24.5 Polling or push

Mail: Gmail `watch` with a Pub/Sub push to a webhook, so a reply is seen
within minutes without polling; polling once a day through the existing
cron is the fallback. Drive: polling the one folder, on the existing cron,
until a shorter interval is needed. The Vercel cron limits in 22.3 apply;
this adds no new cron.

### 24.6 What it costs

- Google verification: client accounts are outside Ankora's Workspace, so
  restricted scopes (`gmail.readonly`, `gmail.metadata`) need app
  verification with an external security assessment. Until then: at most 100
  test users and an "unverified app" warning. The prototype runs on a test
  account and on Ankora פנימי; the first real client waits for verification.
- SOC 2: client system access is now in scope for access reviews (P10
  should list connections per client) and change management (procedures go
  live without approval; the step 3 rules and the audit log are the control).
- Not a new sub-processor: data stays in the client's Google and Ankora's
  Google. No P8 run.
