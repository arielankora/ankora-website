# 06. Database design

**Proposal.** No migration has been written. Names follow the existing schema: cuid ids,
`@map` to snake case, soft references to `Client` with `onDelete: Restrict`.

## 1. Which entities are needed

| Suggested | Decision |
|---|---|
| `OtpCustomerSettings` | Keep |
| `OtpSenderRule` | Keep |
| `OtpPairingSession` | Keep |
| `OtpDevice` | Keep |
| `OtpCode` | Keep, **metadata only** |
| `OtpMessage` | **Drop.** The message is never stored. A table for it would invite storing it |
| `OtpAccessLog` | **Drop.** `AuditEvent` already does this, append-only, with screens and reports |
| `OtpRequest` | **Add**, for the request window in doc 03 |

```mermaid
erDiagram
  Client ||--o| OtpCustomerSettings : has
  Client ||--o{ OtpSenderRule : allows
  Client ||--o{ OtpPairingSession : opens
  Client ||--o{ OtpDevice : owns
  Client ||--o{ OtpRequest : receives
  OtpPairingSession |o--o| OtpDevice : creates
  OtpSenderRule ||--o{ OtpRequest : scopes
  OtpRequest ||--o{ OtpCode : collects
  OtpDevice |o--o{ OtpCode : delivers
```

## 2. Entities

### OtpCustomerSettings

| Field | Type | Note |
|---|---|---|
| `clientId` | String, primary key | One per client |
| `enabled` | Boolean, default false | |
| `enabledAt`, `enabledById` | DateTime, User | Consent itself is on `OtpDevice` |
| `codeTtlSeconds` | Int, default 300 | 60 to 600 |
| `createdAt`, `updatedAt` | DateTime | |

Retention: life of the client. Withdrawal sets `enabled` to false. The history is in the
audit trail.

### OtpSenderRule

| Field | Type | Note |
|---|---|---|
| `id`, `clientId` | String | |
| `serviceName` | String | Shown on screens |
| `credentialId` | String, optional | The vault entry it belongs to |
| `senders` | String[] | Names or numbers, as displayed |
| `phrases` | String[] | At least one, needed for iPhone |
| `codePattern` | Enum | `DIGITS`, `ALPHANUMERIC`. No free regular expressions, which could hang the server |
| `category` | Enum | `GENERAL`, `SENSITIVE` |
| `alternativesNote` | String, optional | Whether a separate Ankora user is possible |
| `approvedAt`, `approvedById` | DateTime, User | Inactive until a client admin approves |
| `deletedAt` | DateTime, optional | |

Indexes: `[clientId, deletedAt]`. The credential must belong to the same client.

### OtpPairingSession

| Field | Type | Note |
|---|---|---|
| `id`, `clientId`, `createdById` | String | |
| `tokenHash` | String, unique | SHA-256 |
| `deviceLabel` | String | For example "Office phone" |
| `expiresAt`, `usedAt`, `cancelledAt` | DateTime | |

Indexes: `[clientId, expiresAt]`. Creating a session cancels the creator's previous open
one. Deleted a day after expiry.

### OtpDevice

| Field | Type | Note |
|---|---|---|
| `id`, `clientId` | String | One client per device in the first phase |
| `label` | String | Chosen by the client |
| `platform` | Enum | `ANDROID`, `IOS` |
| `status` | Enum | `PENDING_TEST`, `ACTIVE`, `PAUSED`, `REVOKED` |
| `publicKey`, `previousPublicKey`, `previousKeyUntil` | Bytes, DateTime | Android |
| `tokenHash`, `tokenExpiresAt` | String unique, DateTime | iPhone |
| `consentVersion`, `consentAt` | String, DateTime | Consent of the phone's owner |
| `osVersion`, `appVersion` | String | To explain failures |
| `lastSeenAt`, `lastAcceptedAt` | DateTime | Status screen |
| `ignoredCount`, `ignoredSince` | Int, DateTime | Shows filtering that is too broad |
| `pairedById`, `revokedAt`, `revokedById` | | |

Indexes: `[clientId, status]`, unique `tokenHash`.

**Not stored:** phone number, owner name, model identifier, advertising or hardware ids,
location, contacts.

Retention: after revocation, key material is cleared at once and the row is deleted after
90 days.

### OtpRequest

| Field | Type | Note |
|---|---|---|
| `id`, `clientId`, `ruleId`, `requestedById` | String | |
| `taskId` | String, optional | If given, a task of the same client |
| `status` | Enum | `OPEN`, `RECEIVED`, `USED`, `EXPIRED`, `CANCELLED` |
| `expiresAt`, `closedAt`, `createdAt` | DateTime | |
| `clientConfirmedAt`, `clientConfirmedById` | DateTime, User, optional | Money transfer or password change |
| `manualTokenHash` | String, optional, unique | Link for typing a code |

Indexes: `[clientId, ruleId, status, expiresAt]` for reception,
`[requestedById, status]` for the screen. Deleted after 30 days.

When two employees have open requests for the same service, the code goes to the **oldest
open** request. The second gets the next one. A repeated code with no request still open
goes to the latest request that already received one and has not closed, as a second code. The screen states that someone else is
waiting.

### OtpCode

| Field | Type | Note |
|---|---|---|
| `id`, `clientId`, `requestId` | String | |
| `deviceId` | String, optional | Empty for a typed code |
| `messageId` | String, optional | Random id from Android, for duplicates |
| `source` | Enum | `ANDROID`, `IOS`, `MANUAL` |
| `lowConfidence` | Boolean | Extraction was ambiguous |
| `receivedAt`, `expiresAt` | DateTime | |
| `firstRevealedAt`, `usedAt` | DateTime, optional | |

Indexes: `[requestId]`, `[clientId, expiresAt]`, unique `[deviceId, messageId]`.

**There is no column for the code, its length, a hash of it, or the text.** A hash of six
digits can be reversed by trying them all. Deleted after 30 days. The audit row remains.

## 3. Redis keys

| Key | Value | Lifetime |
|---|---|---|
| `otp:<env>:code:<codeId>` | Encrypted envelope: ciphertext, IV, tag, wrapped data key, `kekRef` | Until `expiresAt` |
| `otp:<env>:nonce:<deviceId>:<nonce>` | `1` | 10 minutes |
| `otp:<env>:dup:<keyed hash>` | `1` | 2 minutes on iPhone, 10 on Android |

All are written with an expiry in the same command, so no key can exist without one.

**Order of writes:** Redis first, then Postgres. If Postgres fails, the unseen code expires
by itself. If Redis fails, nothing is recorded and the phone retries. The duplicate marker
is written last, so a retry after a failure is not mistaken for a duplicate. Two simultaneous
retries are stopped by the unique constraint on `[deviceId, messageId]`.

## 4. Tenant isolation

- Every table carries `clientId`, even where it could be derived.
- Domain functions filter by client in the query itself.
- A device's client comes from its credential, never from the request body.
- Composite references keep a code, its request and its device in one client. If Prisma
  makes this impractical, the domain layer checks it inside the transaction.

## 5. Cleanup and backup

| Model | Nightly backup | Reason |
|---|---|---|
| `OtpCustomerSettings`, `OtpSenderRule` | DUMP | Configuration |
| `OtpDevice` | DUMP without `tokenHash` | Consent evidence. iPhones reconnect after a restore |
| `OtpPairingSession`, `OtpRequest`, `OtpCode` | SKIP | Short-lived |

A step in an existing daily job deletes old rows. It handles metadata only, so a missed
run never extends the life of a code. Preview copies contain device rows, so preview must
refuse all device traffic.
