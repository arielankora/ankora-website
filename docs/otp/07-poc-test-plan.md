# 07. Proof of concept test plan

**No test here has been run.** An emulator, simulator or `adb emu sms send` is useful while
developing, but does not count as evidence. A pass requires a physical phone, a real SIM
and a real SMS.

## 1. Rules

- Use the phones of Ankora team members who agreed, and their own accounts. No client data.
- First services: Google, a bank, LinkedIn, gov.il. Bank and gov.il tests stop at a login code.
  No transfer, payment or password change.
- The test receiver is an isolated deployment with its own database, Redis store and key.
  Never production.
- Do not keep codes in screenshots, logs or this document. Record results and times.
- Each result has: date, tester, phone model, OS version, carrier, expected, actual, and
  pass, fail or blocked.

## 2. Equipment

Available now: an iPhone 15 Pro Max on iOS 27.2.1, and a Samsung Galaxy S23 FE
(SM-S711B/DS, dual SIM) on Android 16, One UI 8.5. The rest of the table is still missing, so one phone passing does not prove others.

The Samsung can run A1 to A4 and A6 to A20 as an Android 16 result. **It cannot answer A4 or A5 for
Android 17.** If it is updated during the tests, record the date, because results before and after are
not comparable. An Android 17 phone is still needed before deciding on the Android agent.

| Item | Why |
|---|---|
| Android 17 phone | New code protection |
| Samsung on a currently supported version | Assumed common, with strict battery management |
| Xiaomi or similar | Assumed most aggressive at stopping background apps |
| iPhone on iOS 27 | New automation model |
| iPhone on iOS 26 | Previous automation model |
| Two Israeli SIMs from different carriers | Sender names may differ |
| A list of ten target services | Real message formats |

**Before writing code,** collect for each target service: sender, wording in Hebrew and
English, code form, and whether the message is in WebOTP format (ends with a line such as
`@example.com #123456`) or SMS Retriever format (contains an 11 character app hash). Record
the structure with the code replaced by zeros. This determines how many services can ever
work on Android 17.

### Message formats collected, 22.12.2026

Read from screenshots of real messages. Digits are replaced by zeros. The Android column is
**expected** from Google's documentation, not tested.

| Service | Sender | Structure | WebOTP line | Expected on Android 17 |
|---|---|---|---|---|
| National identification system | `GOVil` | `קוד האימות הוא 000000 להמשך התהליך במערכת ההזדהות הלאומית` | No | Arrives, with target API 36 |
| Tax Authority | `RMisimOTP` | `000000 הוא קוד אימות חד פעמי לקבלת שירות מרשות המסים.` | No | Arrives, with target API 36 |
| A bank, business site | Name | Greeting, purpose, warning, `קוד האימות הוא: 00000`, WebOTP line | Yes | Withheld three hours |
| Midrag | `Midrag` | `קוד האימות הוא: 0000 - צוות מידרג`, WebOTP line | Yes, in 2026 messages. No in 2024 | Withheld three hours |
| easy | `easy` | English and Hebrew, code repeated, WebOTP line | Yes in December. No in October | Withheld three hours |
| B144 | `144` | `קוד 00000`, WebOTP line | Yes in December. No in October | Withheld three hours |
| A second bank | Not visible | Hebrew: warning, support number, `קוד האימות שלך הוא: 000000`. English: `000000 is your verification code` and the bank's name | No | Arrives, with target API 36 |
| A third bank | Short number, also its support line | Purpose with the **transfer amount**, valid 20 minutes, warning, `קוד האימות שלך הוא 000000`, bank name | No | Arrives, with target API 36 |
| A payroll service | Name of a **shared identity provider**, not of the service | `Your [service] verification code is: 000000` | No | Arrives, with target API 36 |
| An accounting service | Its own name | `Your [service] verification code is 000000` | No | Arrives, with target API 36 |
| Unidentified sender | Not visible | Two ordinary messages with no service name, and one with `<#>` and an 11 character app hash | SMS Retriever in one of three | That one withheld three hours |

**Findings**

- **Five of eleven senders use a protected format, at least some of the time**, and three of them were
  seen moving to it. On Android 17 an automatic agent would probably miss those messages. Older
  Android versions are not affected by this rule. Both work services seen so far send ordinary
  messages. LinkedIn and Google samples are still missing.
- One sender's messages do not name the service. An iPhone phrase filter cannot tell which service they
  belong to. The open request must supply that, or the code is marked uncertain.
- One bank does not state the purpose of the code. For it, the client confirmation of a money transfer
  (doc 04, section 9) cannot be triggered from the text.
- One service may use different texts in Hebrew and English, so a rule needs several phrases.
- **The sender is not always the service.** The payroll service's codes come from an identity provider
  that serves many companies. A rule must match sender and phrase together, never sender alone.
- All nine senders visible in the samples are names or a short number, so an iPhone automation needs a phrase filter.
  Suggested phrases: `ההזדהות הלאומית`, `מרשות המסים`, `צוות מידרג`, and for the others
  the site address in the last line.
- One bank message holds four numbers: an amount, a validity time, a support line and the code. Only
  the number after `קוד האימות שלך הוא` is right. Choosing the first number would show the amount.
- The Android phone receives codes on two SIMs, so A19 is a real case and not an edge case.
- Extraction must handle 4, 5 and 6 digits, a leading zero, a code before or after the word `קוד`, the
  same code repeated, and a double space. A code repeated in the WebOTP line confirms the choice.
- Two of three banks state the purpose, one with the amount. A login and the creation of a standing order arrive from the same sender
  with nearly the same text, so the purpose can and must be read (doc 04, section 9).
- All three banks say not to give the code to anyone else. Counsel should see the exact wording.
- One sender mixes codes and marketing, so sender alone is not a sufficient filter.

## 3. Android

| Id | Test | Pass when |
|---|---|---|
| A1 | Install the signed APK from the official page through Chrome, in Israel, with Play Protect on | Installs. Record each warning. **Stop condition if blocked** |
| A1b | Same, with Samsung Auto Blocker on, if present | Behaviour recorded. We do not plan on asking clients to turn protections off |
| A2 | Install it from WhatsApp and from a file manager | Behaviour recorded |
| A3 | Grant SMS permission, including restricted settings | A non-technical person succeeds with our instructions |
| A4 | Receive an ordinary code, targeting API 36, on Android 17 | Received within 5 seconds |
| A5 | Receive WebOTP and SMS Retriever formats on Android 17 | Delay confirmed and recorded |
| A6 | Hebrew message, multi-part message, RCS message | SMS is read correctly. RCS result recorded |
| A7 | Extraction on the collected samples | Correct code or marked as uncertain. Never a wrong code shown as certain |
| A8 | Unmatched personal message | Network capture shows nothing sent |
| A9 | Delivery on Wi-Fi and on mobile data | Under 10 seconds from arrival to screen, in 95 of 100 |
| A10 | No network for 2 minutes, then restored | Delivered once, with only the remaining lifetime |
| A11 | No network for 10 minutes | Item erased, not delivered |
| A12 | Restart, then a message before and after first unlock | Works after unlock. Before unlock recorded |
| A13 | App in background, screen off, 24 hours, battery saver on | Message delivered |
| A14 | Default battery setting for 7 days, per manufacturer | Delivered, or guidance for an exemption proven |
| A15 | Force stop | Reception stops as Android defines. Status screen shows it within a day |
| A16 | Revoke from the server, then send a message | Refused, app erases its data |
| A17 | Replay a captured request, change its body, change its time | All refused |
| A18 | Update to a new APK | Pairing survives |
| A19 | Two SIMs | Both received, or limitation recorded |
| A20 | Device lock removed or changed | Keystore key still works, or the app asks to reconnect |

## 4. iPhone

Run each on iOS 26 and iOS 27.

| Id | Test | Pass when |
|---|---|---|
| I1 | Add the shortcut from a link and paste the connection code | A non-technical person succeeds |
| I2 | Create the automation from our instructions | Under 5 minutes, unaided |
| I3 | On iOS 27, does the shared shortcut carry its trigger? | Recorded |
| I4 | Trigger on a real code from a name, a short number and an unsaved number | Triggers for each |
| I5 | Phrase filter in Hebrew and English | Only matching messages run |
| I6 | Can sender and arrival time be passed on? | Recorded. Determines the API fields |
| I7 | Runs without confirmation | No tap from the second run. First-run prompts recorded |
| I8 | HTTP request with the token in a header | Arrives. No secret in the URL |
| I9 | Locked phone, screen off, for 1 and 12 hours | Delivered |
| I10 | After restart, before and after first unlock | Recorded |
| I11 | Low Power Mode, Focus mode, no network | Recorded. No retry is expected |
| I12 | Message placed in a filtered or unknown senders list | Recorded |
| I13 | iMessage, RCS and SMS | Recorded |
| I14 | iOS update, then a message | Still runs, or the failure is recorded |
| I15 | 7 days of normal use, at least 30 messages | 90 percent delivered within 15 seconds |
| I16 | Revoke, then a message | Refused |
| I17 | Fallback: open the link and type the code | Under 20 seconds |
| I18 | Notifications shown to the owner on every run | Recorded, acceptable to a pilot user |

## 5. Backend

These can be automated and must pass in CI: tenant isolation across two clients, order of
checks in reveal, no code or text in logs and audit rows, expiry on read, Redis outage
answers 503, single-use pairing under concurrent requests, sensitive messages need a
sensitive rule, duplicate handling, request matching with two employees.

Extraction gets a fixture file of synthetic messages in Hebrew and English, including
amounts, dates, phone numbers and order numbers beside the code.

## 6. Decision after the proof of concept

| Result | Decision |
|---|---|
| A1 blocked in Israel and appeal refused | No self-service Android. Choose dedicated phones or typing |
| Most target services use a protected format (A5) | Android agent has little value. Reconsider |
| A14 fails on a common manufacturer | Exclude it, or make the exemption a setup step |
| I7 or I9 fails | iPhone gets the typing fallback only |
| I15 between 60 and 90 percent | iPhone is offered as "assisted", with the fallback first |
| All pass | Continue to phase 2 of the roadmap |

## 7. Result log

| Date | Id | Phone and OS | Result | Notes |
|---|---|---|---|---|
| | | | Not run | |
