# 03. Proposed architecture

Everything labelled **Proposal** is open until approved. Platform facts are
**Verified** in the linked source, not on a phone.

## 1. First ask whether SMS is needed

Forwarding a personal phone's messages is the most intrusive way to get a code.
For each service, choose the first option that works:

1. A separate user for Ankora at the service, with Ankora's own second factor.
2. An authenticator app or passkey enrolled for Ankora.
3. A phone number dedicated to the client's work, held by Ankora or the client.
4. SMS forwarding from the client's phone. This project.

**Decision, 22.12.2026:** a personal phone may be used, and options 1 to 3 are advice, not a
condition. The sender rule screen shows them and has an optional note.
Option 3 also avoids nearly every platform limit below.

## 2. The whole picture

```mermaid
flowchart LR
  subgraph Client phone
    A[Android agent]
    I[iPhone Shortcut]
  end
  subgraph Ankora on Vercel
    D[Device routes<br/>/api/otp/device/*]
    L[lib/app-domain/otp]
    R[Reveal route]
    P[Portal: connect, status, disconnect]
    S[Vault screen: active codes]
  end
  Re[(Redis<br/>sealed code, 5 min)]
  Pg[(Postgres<br/>metadata, audit)]
  A -->|signed request| D
  I -->|device token| D
  D --> L
  P --> L
  S --> R --> L
  L --> Re
  L --> Pg
```

The phones are thin and separate from each other. One backend decides what is
eligible, extracts the code, stores it and controls access.

## 3. The code request window

**Proposal, recommended.** A code is accepted only while someone at Ankora is
waiting for it.

1. An employee opens the vault entry and clicks "I need a code". Naming a task
   is optional (decision, 22.12.2026), as it is in the vault today.
2. That opens a request for one client and one service for 10 minutes.
3. The employee signs in at the service, which sends the SMS.
4. A matching message is accepted and shown to that employee. A message with no
   open request is dropped, and only a counter is kept.

It costs one click. In return, codes for the client's own logins never enter
Ankora, and the client can see who asked and when. It also answers the brief's demand that the system
serve only authorized activities.

If this is rejected in review, the fallback is to accept every message that matches
a rule. `OtpRequest` is then removed from doc 06.

## 4. Flow of one code

1. The phone receives an SMS and applies its local filter.
2. It sends the sender, the text and the time over HTTPS.
3. The server authenticates the device and rejects replays.
4. Checks run in order: device active, consent valid, sender rule matches,
   sensitive service enabled, request open.
5. The code is extracted in memory. The text is discarded and never written.
6. The code is sealed and written to Redis with an expiry. Metadata goes to Postgres.
7. The employee's screen, polling while visible, shows "code received".
8. Reveal checks permission, assignment and passkey, writes the audit row, decrypts
   and shows the code with a countdown.
9. "Used" deletes it at once. Otherwise Redis deletes it at expiry.

Default lifetime is 5 minutes from arrival on the phone. A delayed delivery gets
only the time that is left.

## 5. Component A: Android agent

**Proposal:** one small Kotlin app, distributed by Ankora as a signed APK.

| Part | Design |
|---|---|
| Receive | Manifest receiver for `SMS_RECEIVED`, limited to `BROADCAST_SMS` holders. Joins multi-part messages |
| Permission | `RECEIVE_SMS` only. Not `READ_SMS`, so the app cannot read existing messages |
| Local filter | Sender and phrase rules fetched from the server. No match means nothing leaves the phone |
| Send | Immediate attempt, then WorkManager while the code can still be valid. The pending item is stored encrypted and erased on success or expiry |
| Identity | Key pair in the Android Keystore. Only the public key leaves the phone |
| Screens | Connect, permission help, status, last sent (service and time only), pause, disconnect |
| Excluded | Analytics, crash SDK, Firebase, advertising, cleartext traffic, cloud backup |
| Updates | The app compares its version with the server's and links to the new APK. The user installs it |

### Android limits

| Limit | Status | Effect |
|---|---|---|
| [Android 17](https://developer.android.com/about/versions/17/behavior-changes-all): messages in SMS Retriever and WebOTP format are withheld from other apps for three hours, whatever the app targets | Verified | These codes will never arrive in time |
| [Android 17](https://developer.android.com/about/versions/17/behavior-changes-17): ordinary code messages are withheld for three hours from apps targeting API 37 | Verified | The agent must target API 36. This works today and will not work forever |
| [Play Protect](https://developers.google.com/android/play-protect/warning-dev-guidance) can block installation from a browser or messaging app when an app declares SMS permissions | Verified | May stop onboarding completely |
| Whether that block is active in Israel | **Assumption: yes** | First thing to test |
| [Google Play policy](https://support.google.com/googleplay/android-developer/answer/10208820) limits SMS permissions to default handlers and listed exceptions | Verified | Play distribution is not realistic |
| [Developer verification](https://developer.android.com/developer-verification) is required in four countries since 30.9.2026 and expands globally in 2027 | Verified for the plan, date for Israel unknown | Ankora needs a verified developer identity |
| Restricted settings on sideloaded apps require an extra manual step | Verified in documentation | More support during setup |
| Manufacturers stop background apps | Assumption until tested per model | Battery exemption guidance |

**We will not** disguise the app as a companion device, assistant or default SMS app
to gain an exemption, or tell clients to switch Play Protect off. If the block
applies, the choices are Google's appeal process, installation by Ankora with a
cable, a dedicated phone, or the fallback in section 8.

## 6. Component B: iPhone

Apple offers no interface for a third-party app to read SMS. An app would not help,
so the iPhone side is an Apple Shortcuts automation, with no App Store app.

**Design:** a Message automation runs when a text contains a chosen phrase, passes
the message to a shortcut, and the shortcut sends it to Ankora. The shortcut is
shared by link and asks for the connection code during import.

| Fact | Status |
|---|---|
| A [Message trigger](https://support.apple.com/en-au/guide/shortcuts/apdd711f9dff/ios) exists, filtered by sender and by content | Verified |
| Message automations are among those that [can run without asking](https://support.apple.com/en-au/guide/shortcuts/apd690170742/ios) | Verified |
| Automations are set per device | Verified |
| iOS 27 merged automations into shortcuts, so instructions differ from iOS 26 | Verified |
| Only saved contacts can be chosen as sender, so most codes need a phrase filter | Reported |
| It runs on a locked phone, but not after a restart until the first unlock | Reported |
| On iOS 27 a shared shortcut may carry its trigger | Reported |
| An automation may silently stop after an update | Reported |
| Messages sent with a filtered or unknown sender still trigger | Assumption |

**Consequences**

- **Setup is not one tap.** The user approves an automation by hand. The connect page
  gives separate instructions for iOS 26 and iOS 27.
- **Weaker filtering.** The phone filters by phrase only, so an unrelated message
  containing the phrase reaches the server and is dropped there. The consent text
  says so.
- **No request signing.** Shortcuts has no signing action. The device token is a
  bearer secret inside the shortcut. Doc 04 limits what it can do.
- **No heartbeat.** The server cannot tell "broken" from "no messages".

**Android and iPhone will not have equal reliability.** The product should promise
"usually automatic" on iPhone, with the fallback always visible.

## 7. Component C: backend

Within the existing application. No new service.

| Module | Responsibility |
|---|---|
| `lib/app-domain/otp.ts` | Requests, active codes, reveal, mark used |
| `lib/app-domain/otp-devices.ts` | Consent, pairing, status, revocation, rules |
| `lib/otp/ingest.ts` | Pipeline for a device message |
| `lib/otp/extract.ts` | Pure function: text to code and service, Hebrew and English |
| `lib/otp/crypto.ts` | Seal and open, on top of `lib/vault/keys.ts` |
| `lib/otp/store.ts` | The only file that reads or writes codes in Redis |
| `lib/otp/device-auth.ts` | Signature and token verification |

### Where the code is stored

| | Redis with expiry (**Proposal**) | Postgres column |
|---|---|---|
| Deletion at 5 minutes | By the store itself | Needs a frequent job, and expiry checked on read |
| Copies in history, branches and backups | None in Postgres | Yes, encrypted |
| When it is unavailable | Codes cannot be received | Same database as the app |
| Privacy text | Needs a purpose update | Already covered |

Redis wins on the requirement that matters most, limited retention. Conditions
before launch: confirm the store's eviction and persistence settings, keep keys
separate per environment, and answer 503 when it is down so the phone retries.

## 8. Fallbacks

- **Type it:** the connect page gives the phone's owner a field to submit a code to
  an open request. Works on every phone, with no permission.
- **Android single approval:** the
  [SMS User Consent API](https://developers.google.com/identity/sms-retriever/user-consent/overview)
  shares one message after a tap, without SMS permission. Whether it helps when
  Ankora, not the phone, starts the login must be tested.

## 9. Component D: screens

**Client portal, new screen "Phones and codes"**

- **Connect phone:** purpose, then a QR code and a link valid 10 minutes.
- **Phones:** label, platform, status, last activity, disconnect.
- **Services:** which services are allowed. Changes need a client admin.
- **History:** who viewed a code, for which service and when. Never the value.

Only a client `ADMIN` may change anything. A `VIEWER` sees status. Staff preview is
read-only and cannot create a connection link.

**Phone page `/otp/connect`:** opened from the QR code, no login. Explains, records the
phone owner's consent, detects the platform and guides setup. A client admin may
connect another person's phone, but only that person can consent, on that phone.

**Employee, inside `/app/credentials`**

- "I need a code" beside an entry whose service has a rule.
- Active codes: service, client, countdown, reveal, copy, mark used.
- Clear states: waiting, received, expired, phone not reporting, no phone connected.

**QR code:** needs one small library. `qrcode-generator` and `qrcode` are both MIT.
The first has no dependencies and is preferred. It is generated in our own page,
never by an external image service, because it contains the pairing token.

## 10. MCP connector

Codes and message text never reach Claude. No OTP tool is proposed. Possible later:
`get_client_file` could say whether a phone is connected. A structural test will
block imports of `lib/otp` and the OTP domain files from `lib/mcp`.

## 11. Where the Android code lives

**Proposal:** a separate private repository, because it has a different build, signing
key and release cycle, and this repository is public. Creating it needs Ariel's
explicit approval. The alternative is `mobile/otp-android/` here, kept out of the
Vercel build.
