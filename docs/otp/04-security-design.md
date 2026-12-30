# 04. Security design

All controls are **Proposal** unless marked otherwise.

## 1. What is protected and from whom

| Asset | Lifetime |
|---|---|
| The code | Up to 5 minutes |
| The message text | Milliseconds, in memory |
| Device credentials | Until revoked |
| Who asked for which code | As long as the audit trail |

| Threat | Main control |
|---|---|
| Employee views a client they do not serve | Assignment check. Answer is "not found" |
| Stolen employee session | Passkey step-up before reveal |
| Employee misuses access to a client | Request by a named employee, limit, alert, client-visible history |
| Employee takes over an account with a reset code | Recovery is a sensitive service: extra controls in section 9, client notified of each view |
| Stolen device credential | It can only submit. It can never read a code |
| Forged or replayed message | Signature, timestamp, nonce, open request |
| Database copied | No code in Postgres |
| Redis copied | Ciphertext only. The key is elsewhere |
| Pairing link intercepted | Single use, 10 minutes, client notified |
| Fake Ankora APK | One official download page, published certificate fingerprint |
| Phone owner unaware | Consent on the phone itself, visible status, one-tap stop |
| Phishing with a real-time code | No code is accepted without an open request |

**Accepted residual risk:** an authorized employee with a valid passkey can see a code
and act on it. The audit trail deters and explains, it does not prevent. A leak of
Redis and of the production environment within the same five minutes exposes the
codes then active.

## 2. Consent

**Decision, 22.12.2026:** one consent, not two. It is given by **the phone's owner, on the
phone**, during connection: what is read, which services, what is sent, what is kept, how to
stop. It is the one that cannot be dropped, because the messages are theirs. A client admin
starts the connection and chooses the services, with no second consent text.

It stores the text version, time and actor. A material text change requires renewed
consent, and reception pauses until it is given. Withdrawal takes effect immediately
and needs no reason. Texts are written with legal counsel.

## 3. Pairing

- A client admin creates a session: 32 random bytes, only the SHA-256 stored, 10
  minutes, single use, one live session per client admin.
- The link is `https://www.ankora.co.il/otp/connect#<token>`. The part after `#` is not
  sent to the server, so it stays out of access logs and link previews. The page then
  sends it in a POST body.
- Opening the link does not consume it. Only completing the pairing does, in one atomic
  update.
- Failed attempts are limited by address. The tokens are too long to guess.
- On success the client admins get an email naming the label and platform.
- `/otp/connect` gets the strict headers of `/upload`: no referrer, no indexing, no
  third-party scripts.

## 4. Device identity and request authentication

**HMAC-SHA256 was evaluated as requested.** It works, but the server must keep each
device's secret in recoverable form, so a server leak lets an attacker forge messages.
An Android Keystore key pair avoids this: the private key cannot be exported, and the
server holds only a public key. Node verifies it with no new dependency.

| | Android | iPhone |
|---|---|---|
| Credential | ECDSA P-256 key pair in the Keystore | Random token, `ank_otp_` and 32 bytes |
| Stored by Ankora | Public key | SHA-256 of the token |
| Each request | Signature over the string below | Token in the `Authorization` header |
| Body tampering | Detected | Relies on TLS |
| Replay | Timestamp and nonce | Short-lived duplicate check and open request |

Signed string for Android:

```text
ank-otp-v1
<device id>
<unix timestamp>
<nonce, 16 random bytes, base64url>
<HTTP method> <path>
<SHA-256 of the raw body, hex>
```

- The raw body is hashed before JSON parsing.
- Timestamps outside 300 seconds are refused. The response carries the server time so a
  phone with a wrong clock can correct its next request.
- Nonces are kept in Redis for 10 minutes. If Redis is unreachable the request is refused
  with 503, never accepted unchecked.
- HMAC remains the fallback if the proof of concept finds phones with an unreliable
  Keystore.

**Limits on the iPhone token.** Anyone who can open the shortcut can read it. It
therefore only submits messages for one device, cannot read anything, and is replaced by
connecting again.

**Rotation.** iPhone tokens expire after 180 days, with a reminder. Android keys are
replaced through a request signed by the current key. Revocation applies on the next
request. The app then erases its keys, rules and pending items.

## 5. Handling a message

1. HTTPS only. The Android app forbids cleartext traffic and trusts system roots.
   Certificate pinning is not proposed: a certificate change would cut off every phone.
2. Bodies above 4 KB are refused.
3. A message that looks sensitive is accepted only through a rule marked sensitive, so that it
   always gets the controls of section 9.
4. **Duplicates:** Android sends a message id. For iPhone the server derives a keyed hash
   of device, sender and code, held in Redis for 2 minutes. It is keyed because a plain
   hash of six digits is trivially reversed.
5. Text and code never enter an exception, a log, an audit row or an issue report.
   Request bodies are not logged on any path.
6. A dropped message leaves a daily counter by reason. Not its sender or text.

## 6. Encryption and expiry

- AES-256-GCM with a new data key per code, wrapped by the vault's key-encryption key.
- Additional authenticated data `ankora.otp.v1|<code id>|<client id>`, so an OTP value
  cannot be opened as a vault entry or as another client's code.
- The Redis key contains the environment and the code id only.
- `expiresAt` is also checked on read, so a store that deletes late does not matter.
- No code is kept past 10 minutes in any configuration.

## 7. Employee access

Order copied from the vault, in one function:

1. Permission `otp.reveal`.
2. The client is in `listAccessibleClients`. Otherwise 404 and a denied audit row.
3. Passkey step-up within 5 minutes.
4. Hourly limit, counted from audit rows in Postgres.
5. The code is active and belongs to that client.
6. The audit row is written and awaited.
7. Decrypt and answer with `no-store`.

**Proposal:** only the employee who opened the request can reveal, and admins can too,
as in the vault. Another assigned employee may open their own request.

The screen hides the code after 30 seconds and clears the clipboard, as the vault does.
Alerts go out on an unusual number of reveals or repeated refusals.

## 8. Audit events

Names proposed for `recordAudit`. The value of a code never appears.

| Event | Recorded detail |
|---|---|
| `otp.settings.enabled`, `.disabled`, `otp.device.consent_renewed` | Text version |
| `otp.rule.created`, `.changed`, `.deleted` | Service, category |
| `otp.pairing.created`, `.completed`, `.failed` | Platform, label |
| `otp.device.revoked`, `.rotated` | By client, phone or Ankora |
| `otp.request.opened`, `.cancelled` | Service, task |
| `otp.code.received` | Service, device, extraction confidence |
| `otp.code.reveal`, `.reveal_denied`, `.used` | Task, or the reason for refusal |

Task is recorded when given. The leaver report includes `otp.code.reveal`. Codes are expired by then, so the row
shows what was accessed, not something to change.

## 9. Sensitive services

**Decision, 22.12.2026:** banking, payment and account recovery codes are not blocked, and
are **on by default**. The first
services are Google, banks, LinkedIn and gov.il. Three of the four carry high risk, so they get
stronger controls instead of a refusal.

| Category | Default | To change |
|---|---|---|
| Services in Ankora's prepared list, including banks, payments, account recovery and gov.il | On when a phone is connected | A client admin switches the service off |
| A service outside the list | Not received | A client admin adds a rule |

Extra controls for sensitive services (**Proposal**):

- The phone's consent page names each one. Adding one later requires a new consent.
- The client is notified by email of every view.
- Only the employee who opened the request can reveal. Admins are not exempt.
- The code is shown once, with a new passkey check, not the shared five-minute window.
- The screen shows the service and, where the message contains them, that it concerns a **money
  transfer or a password change** rather than a login. The code is then withheld until the client
  confirms in the portal.

Where the message states an amount, the confirmation request shows it to the client. The amount is
held with the sealed code, expires with it, and is never written to Postgres or the audit trail.

Some banks do not state the purpose in the message (doc 07, section 2). **Proposal:** when the purpose
of a bank's code is unknown, the employee sees a warning and the client is notified at once.

Detection by sender and words is imperfect, so the last control reduces risk and does not remove it.

**Open until counsel answers:** whether a client may hand over these codes at all, by law and by the
terms of the bank, gov.il, Google and LinkedIn. **Recommendation:** no client is connected in
production with these services before that answer. Phone tests use only the tester's own accounts.

## 10. Legal and policy questions

Open until counsel answers. No conclusion is implied.

- Israeli privacy law, including amendment 13, for messages on a personal phone.
- The Payment Services Law on handing authentication means to others.
- Terms of each service that forbid sharing codes.
- A client's authority over the phone of its employee.
- Update to the privacy text for the Redis provider, and whether the 30 day notice applies.

## 11. Release and operations

- The APK signing key is held by Ankora with a protected second copy. If it is lost,
  installed apps can no longer be updated.
- A switch disables all reception at once, independent of a deployment.
- Suspected leak: disable reception, revoke the devices, review the audit trail, inform
  clients under the existing incident commitments.
- An external security review takes place before the first outside client.

## 12. Structural tests to add

- Only `lib/otp/store.ts` touches codes in Redis, and only the reveal route returns one.
- `lib/mcp` cannot import OTP code.
- No logging call in the reception and reveal files.
- No Prisma field can hold a code or message text.
- Every OTP query includes the client id, with integration tests across two clients.
