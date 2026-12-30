# 02. Open-source research

Repositories were cloned and read on 22.12.2026. No code from them was copied.
Licence notes are an engineering reading, **not legal advice**.

## 1. Result

**Clean-room.** Ankora writes a small Kotlin agent of its own. MIT code may be
consulted, and reused with attribution where it saves real work. AGPL code is not
used. No project is adopted as a base.

| | textbee | android_income_sms_gateway_webhook ("SMS Forwarder") | get-sms |
|---|---|---|---|
| Repository | [vernu/textbee](https://github.com/vernu/textbee) | [bogkonstantin/...webhook](https://github.com/bogkonstantin/android_income_sms_gateway_webhook) | [beautifulSoup/get-sms](https://github.com/beautifulSoup/get-sms) |
| Licence | **AGPLv3 since 4.11.2026**, MIT before | **MIT** | **MIT** |
| Purpose | Full SMS gateway platform | Forward SMS to a webhook | Personal inbox for codes |
| Stack | NestJS, MongoDB, Redis, Firebase, Next.js, Kotlin | Java Android app only | Express, SQLite |
| Last commit seen | 20.12.2026 | 10.6.2026 | 21.7.2026 |
| Activity | Very active | Slow and steady | Five commits in total |
| targetSdk | 36 | 33 | None |
| iPhone | No | No | Yes, through Shortcuts |
| Tenant isolation | Per user account | None | None, by its own statement |
| Stores full SMS | Yes | In the phone's pending send queue | Yes, permanently, as plain text |
| Decision | **Reject** current code. MIT-era code is a reference | **Reference**, selective reuse allowed | **Reject**. Read its iPhone guide only |

## 2. Two corrections to the brief

1. **SMS Forwarder does have a licence.** `LICENSE.txt` is MIT and has been in the
   repository since 6.6.2021 (commit `e38f464`). Reuse is not blocked, provided
   the notice is kept.
2. **textbee changed licence.** Commit `e271f8ad` of 4.11.2026 moved it from MIT to
   AGPLv3. The last MIT commit is `057e0b569a61bbba72dd56ddaba65733012a1818`. A
   file copied from today's `main` is AGPL even if its older version was MIT.

## 3. textbee

**Relevant components**

| Topic | Finding |
|---|---|
| SMS receiver | Manifest receiver for `SMS_RECEIVED`, restricted to senders holding `BROADCAST_SMS` |
| Background work | Immediate upload, then WorkManager with exponential backoff from 10 seconds, up to 26 attempts |
| Retry rule | Retries on network error, 408, 429 and 5xx. Gives up on other 4xx |
| Permissions | Includes screens for Android's "restricted settings" step on sideloaded apps |
| Device registration | Short code or QR. Newer versions add a polled approval flow with a 10 minute window |
| API authentication | A long-lived API key in `x-api-key`, also accepted as a URL parameter |
| Key storage on the phone | Plain SharedPreferences. No Keystore use found |
| Webhooks | HMAC-SHA256 over timestamp and raw body, 300 second window |
| Build | Two flavours, `direct` and `store`. Firebase configuration required |
| Self-hosting | Supported, with MongoDB, Redis and Firebase |
| White-label | Possible by changing domain, package name and signing key, subject to the licence |

**For:** mature handling of vendor quirks, retries and permission help.
**Against:** a second backend and database, Firebase analytics and crash reporting
in the app, full message storage, a key type that does not meet our security rules,
and many features Ankora does not need.

**AGPLv3 obligations if current code were used**

- Section 13: a modified version that users reach over a network must offer those
  users its complete corresponding source. That is triggered by running the
  service, with no distribution needed.
- Giving the APK to clients is distribution, so the app's corresponding source
  must be offered to them, under the same licence.
- How far this reaches into code combined with it is a legal question. The
  practical risk is an obligation on Ankora's own backend.

## 4. SMS Forwarder

**Relevant components:** a compact receiver that joins multi-part messages, a
WorkManager sender, per-sender rules, regular expression extraction, and a boot
receiver.

**Do not copy:** its mode that ignores TLS errors, permission for cleartext
traffic, `allowBackup=true`, signing without a timestamp or nonce, secrets in
plain SharedPreferences and in the exported backup, and the message and signing secret in
WorkManager's input data, which is kept unencrypted on the phone until the job ends.

**Lesson:** its README states that Google Play does not accept it and that Play
Protect may warn, block or remove it. Its
[issue 116](https://github.com/bogkonstantin/android_income_sms_gateway_webhook/issues/116)
reports the Android 17 limits described in doc 03.

## 5. get-sms

**Useful as reading:** its iPhone Shortcut guide, and the simple heuristic of taking
the first run of 4 to 8 digits after an indicator word.

**Reasons to reject:** single user, token inside the URL, permanent plain-text
archive, and codes exposed to an AI agent, which contradicts Ankora's published
commitment.

## 6. Commercial services named in the brief

MirrorSMS and the hosted textbee service are not dependencies in any phase,
including the proof of concept. Using one, even briefly, would send clients' codes
to a new sub-processor.

## 7. Rules for reuse

1. Reuse from MIT sources only, from a named commit.
2. Add the copyright and licence text to `THIRD_PARTY_NOTICES` in the Android
   project and to the app's licences screen.
3. Nobody copies from textbee after `057e0b56`.
4. Every new dependency is recorded with its licence before it is merged.
