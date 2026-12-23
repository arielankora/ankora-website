# 08. Implementation roadmap

**Proposal.** Each phase ends at a gate. Work does not continue past a gate without the
named approval. Durations are left out until the proof of concept is scheduled and staffed.

## Phase 0. Decisions

- Answer the remaining business questions in section 2.
- Get legal advice on the questions in doc 04, section 10.
- First services: Google, banks, LinkedIn, gov.il.

**Gate 0:** decisions recorded in section 2. Recommended: counsel's answer before a client is
connected with sensitive services, not before phone tests.

## Phase 1. Proof of concept on phones

1. Message formats of the target services, with no code written.
2. Android: a minimal receiver app for tests A1 to A6. **A1 is first**, because it can end the
   Android plan.
3. iPhone: a hand-made shortcut to a test receiver.
4. An isolated receiver, then the remaining tests.
5. Start developer verification for Ankora in Google's console, if A1 permits.

**Gate 1:** results recorded in doc 07, and a choice of supported platforms.

## Phase 2. Backend core

1. Migration, permissions, audit labels, backup decisions.
2. `lib/otp`: crypto, store, extraction, device authentication, with unit tests.
3. Pairing, reception, revocation. Integration tests with two clients.
4. Structural guards from doc 04, section 12.
5. Everything behind an off switch, off in production and refusing traffic in preview.

**Gate 2:** CI green, security review of this phase, storage settings confirmed.

## Phase 3. Screens

1. Employee: request, waiting, reveal, mark used.
2. Portal: consent, services, phones, history.
3. Phone page with typing fallback. **This alone is a usable first release:** it works on
   every phone and needs neither APK nor automation.
4. Hebrew and English text, the in-product guide, `qa/manifest.json`.

**Gate 3:** internal use at Ankora with the typing fallback.

## Phase 4. Phone agents

- **4a. iPhone:** published shortcut, instructions per iOS version, status rules.
- **4b. Android:** production app, signing key custody, download page, update check.

The two are independent and can ship separately.

**Gate 4:** doc 07 repeated with release builds, on physical phones.

## Phase 5. Pilot

1. Ankora's own accounts.
2. One client that agreed in writing, one or two services. Sensitive ones only after
   counsel's answer.
3. Measure delivery rate, time to screen, ignored messages, support requests.
4. External security review, and updated privacy text published with the notice required.

**Gate 5:** Ariel approves wider availability.

## Phase 6. Operation

- Test each new Android and iOS version during its beta.
- Follow Google's API level rules, since the agent depends on targeting API 36.
- Quarterly review of rules, idle devices and access patterns.

## 1. Dependencies

```mermaid
flowchart LR
  G0[Gate 0: decisions] --> P1[Phone tests]
  G0 --> B[Backend core]
  P1 --> G1[Gate 1: platforms]
  B --> U[Screens and typing fallback]
  G1 --> I[iPhone shortcut]
  G1 --> N[Android app]
  B --> I
  B --> N
  U --> Pi[Pilot]
  I --> Pi
  N --> Pi
```

**Update after the first message samples, 22.12.2026:** five of eleven senders use a format that
Android 17 withholds, at least sometimes (doc 07, section 2). Recommended priority is therefore iPhone and typing first,
and Android only after a test on a real phone.

**Recommended order:** phase 1 before phase 2. If time matters, the backend and typing
fallback can start in parallel after gate 0, because they are useful whatever the phone
tests show.

## 2. Business questions

Questions 1 to 5 and 12 were decided on 22.12.2026. The others are open.

| # | Question | Decision or recommendation |
|---|---|---|
| 1 | Is SMS from personal phones the first choice, or the last resort? | **Decided:** a personal phone is allowed. No need to rule out alternatives |
| 2 | Are banking, payment and recovery codes out permanently? | **Decided:** no. On by default, can be switched off per service, extra controls (doc 04, section 9) |
| 3 | Are codes accepted only during an open request with a task? | **Decided:** no task needed. The one-click request stays as a proposal |
| 4 | Who consents: the client's admin, the phone's owner, or both? | **Decided:** one consent. Implemented as the phone's owner |
| 5 | Which services and which clients come first? | **Decided:** Google, banks, LinkedIn, gov.il. Ankora's own accounts, then one client |
| 6 | Is an app that Google may block or restrict acceptable for our brand? | Decide after test A1 |
| 7 | Does Ankora register as a verified Android developer, and in whose name? | Yes, as the company, if Android continues |
| 8 | Is the lower reliability on iPhone acceptable? | Yes, with the fallback visible |
| 9 | May encrypted codes be held in Redis, with the privacy text updated? | Yes, after counsel approves |
| 10 | Do Ankora admins see codes of all clients, as in the vault? | Yes, for consistency |
| 11 | Does the client see who viewed codes? | Yes |
| 12 | Where does the Android code live? | **Decided:** a new private repository, created when the Android app starts |
| 13 | Can one phone serve several clients? | Not in the first phase |
| 14 | Who supports clients during phone setup? | Name a person before the pilot |

## 3. Main risks

| Risk | Chance | Impact | Response |
|---|---|---|---|
| Play Protect blocks installation | High, unverified | Stops self-service Android | Test first, appeal, dedicated phone |
| Android extends the protection to our target level | High over time | Android stops working | Follow betas, keep the fallback |
| iPhone automation stops silently | Medium | Missing codes, support load | Status, reminder, fallback |
| Law or service terms forbid a use, especially banks and gov.il | Unknown | Service excluded, possibly most of the first list | Counsel, allow list |
| Client trust after a mistake with a personal message | Low | High | Request window, narrow rules, no storage |
| AGPL code enters the project | Low | High | Rules in doc 02, section 7 |

## 4. Definition of done for each change

Tests pass, both languages exist, audit labels exist, the MCP connector was considered and
documented, no code or message text can reach a log, and any claim that a phone feature
works points to a row in doc 07.
