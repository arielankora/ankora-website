# 01. Existing architecture, as it matters to OTP

Everything here is **Verified** by reading `main` at `953e48b`, unless labelled
otherwise.

## 1. The platform

| Area | What exists | Where |
|---|---|---|
| Frontend | Next.js 16 App Router, React 19, TypeScript, Tailwind, Hebrew and English through next-intl | `app/(product)/app`, `components/app`, `messages/*.json` |
| Backend | The same Next.js application on Vercel functions. No separate API service | `lib/app-domain/*`, server actions, `app/api/*` |
| Database | Neon Postgres through Prisma 6. Migrations run in the build | `prisma/schema.prisma` |
| Fast store | Upstash Redis over REST with plain `fetch`, used only for rate limits | `lib/rate-limit.ts`, `lib/rate-limit-redis.ts` |
| Sign-in | NextAuth v5 with JWT. Staff need a passkey as a second factor | `auth.ts`, `lib/app-auth/session.ts`, `lib/app-auth/second-factor.ts` |
| Sessions | Every request rechecks that the user is ACTIVE and that `tokenVersion` matches | `lib/app-auth/session.ts` |
| Jobs | Vercel crons, each running once a day | `vercel.json`, `lib/cron-run.ts`, `lib/cron-auth.ts` |
| Monitoring | `reportIssue` records a system issue and emails admins when it is critical | `lib/system-issues.ts`, `instrumentation.ts` |
| Deployment | Vercel, Node 24. Checks in `.github/workflows/qa.yml` | `vercel.json`, `qa/` |

## 2. People, tenants and permissions

- **Roles:** `SUPER_ADMIN`, `ANKORA_ADMIN`, `ANKORA_EMPLOYEE`, `CLIENT_USER`.
- **Tenant:** `Client`. There is no separate tenant layer or row-level security
  in Postgres. Isolation is enforced in the domain layer.
- **Employee to client:** `UserClientAccess`. `listAccessibleClients(actor)`
  returns only assigned clients for employees and all active clients for admins.
- **Client side:** `ClientUser` links a person to a client as `ADMIN` or
  `VIEWER`. One person may belong to several clients.
- **Permissions:** a static role map in `lib/app-auth/permissions.ts`, checked by
  `can` and `assertCan`, documented in `docs/roles-permissions.md`.
- **Portal:** `resolvePortalClient(actor)` picks the client;
  `assertPortalWritable(ctx)` keeps an Ankora staff preview read-only.

## 3. The password vault

The closest existing feature, and the pattern OTP follows.

- `ClientCredential` rows hold ciphertext only. Each row has its own AES-256-GCM
  data key, wrapped by a key-encryption key held outside the database. The
  additional authenticated data binds a row to its id and client.
- `revealCredential` is the only function that returns plaintext, and one POST
  route is the only caller. Its order is fixed: permission, client assignment
  (a miss answers "not found"), passkey step-up, hourly limit, task check, audit
  row awaited, and only then decryption.
- `RevealCredential.tsx` shows the value for 30 seconds and clears the clipboard.
- `tests/unit/vault-guards.test.ts` pins which files may touch secrets and
  forbids the MCP connector from reaching the vault.
- `lib/app-domain/credential-exposure.ts` reports what a leaving employee saw.
- The client portal does not show clients their vault.

**Why OTP needs its own storage.** Credentials live until deleted, are included in
backups and are edited by staff. Codes live for minutes, must not be backed up and
are written by a phone. Two lifecycles in one table would weaken both. The user
experience is shared: codes appear on the same `/app/credentials` screen.

## 4. API conventions that shape doc 05

- Screens call **server actions**, which are thin wrappers over
  `lib/app-domain/*`. Domain functions take `actor` first and own every rule.
- **Route handlers** exist for machine clients, downloads and the vault's
  sensitive JSON calls.
- `middleware.ts` covers `/app/:path*` only. Each `/api` route authenticates
  itself.
- `openJsonRoute` and `isSameOriginJsonPost` protect browser calls. A phone sends
  no `Origin` header, so device routes need their own guard.
- Refusals are `DomainError` values with a code, translated in `messages/*.json`.

## 5. What is reusable

| Need | Reuse | How |
|---|---|---|
| Encrypt a code | `generateDataKey`, `wrapDataKey`, `unwrapDataKey`, `isVaultConfigured` in `lib/vault` | Directly, with an OTP-specific AAD. `sealSecret` is typed to a username, password and notes, so OTP gets its own small seal function |
| Confirm it is really the employee | `activeStepUp` and `/api/step-up/*` | Directly. The same five-minute window covers vault and codes |
| Who may see what | `can`, `listAccessibleClients` | Directly, with new `otp.*` permissions |
| Audit | `recordAudit` into append-only `AuditEvent` | Directly. No separate OTP access log |
| Pairing | `DeviceLinkCode`, `AgreementSignLink`, `McpFileTicket` | Pattern: hashed, short-lived, single-use, claimed atomically |
| Device token | `lib/mcp/token.ts` | Pattern: prefix, 32 random bytes, only the SHA-256 stored |
| Signed requests | `lib/comms/webhook-signature.ts` | Pattern: timestamp, raw body, 300 second window, constant-time comparison |
| Page opened with no login | `/upload` and its headers in `next.config.mjs` | Pattern for the phone's connect page |
| Alerts, cleanup, health | `sendVaultAlert`, `runCron`, `reportIssue` | Directly |
| Limits | `checkRateLimit`, `clientIpFrom` | For request floods only. It lets traffic through when Redis is unreachable, so the reveal limit is counted from audit rows, as the vault does |

## 6. What does not exist

- **Mobile components:** no Android, iOS or Capacitor code.
- **App links:** no `.well-known` association files.
- **QR generation:** no library. The WhatsApp QR shown today is hosted by the
  communications provider.
- **SMS provider:** none.
- **Jobs more frequent than daily:** none. Five-minute deletion cannot rely on the
  current crons.
- **Expiring storage:** no feature stores data in Redis with a lifetime today.

## 7. Integration points and repository guards

A future implementation must satisfy these, and the test suite enforces most:

| Guard | Consequence |
|---|---|
| `backup-coverage.test.ts` | Each new model needs a DUMP or SKIP decision in `lib/app-domain/backup-coverage.ts` |
| `audit-labels.test.ts` | Each audit action needs a Hebrew and English label |
| `i18n-*.test.ts` | Every string exists in both languages |
| `vault-guards.test.ts` | OTP must not reuse the pinned column names, and gets an equivalent guard |
| `qa/manifest.json` | New routes and screens are registered capabilities |
| `/app/guide` | The in-product guide is updated with the feature |
| `docs/roles-permissions.md` | New permissions are documented |
| `lib/mcp` | Codes never reach the connector. See doc 04 |

## 8. Data copies to account for

Neon keeps point-in-time history, preview deployments use database branches copied
from production, and there is a nightly backup. Anything written to Postgres can
therefore outlive its row. This is the main reason doc 03 keeps the code itself out
of Postgres.

## 9. Published commitments that already apply

From `content/legal/*.ts` and `content/security/*.ts`:

- "Codes" are already named among the client access data Ankora processes.
- Access data is stored only in the vault, encrypted per record.
- Every view needs identity verification on the employee's device and is logged
  with the viewer, the time and the task.
- Access data is never passed to AI systems.
- A new sub-processor requires 30 days' notice.

The listed purpose of the Redis provider is abuse protection. Holding encrypted
codes there is a new purpose, so the text must be reviewed before launch.
