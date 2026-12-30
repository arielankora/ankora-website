# Ankora OTP: project index

Secure forwarding of eligible SMS verification codes from a client's phone to
the Ankora employees who are authorized to use them.

Status, 22.12.2026: kickoff. Research and design only. Nothing here is
implemented, and no platform behaviour has been tested on a physical phone.

| # | Document | Question it answers |
|---|---|---|
| 01 | [Existing architecture](01-existing-architecture.md) | What does Ankora already have, and what is reused? |
| 02 | [Open-source research](02-open-source-research.md) | What may we use from other projects, and under what licence? |
| 03 | [Proposed architecture](03-proposed-architecture.md) | What are the parts and how do they fit? |
| 04 | [Security design](04-security-design.md) | What are the threats and the controls? |
| 05 | [API design](05-api-design.md) | What are the endpoints and schemas? |
| 06 | [Database design](06-database-design.md) | What is stored, for how long? |
| 07 | [Proof of concept test plan](07-poc-test-plan.md) | What must be proven on real phones? |
| 08 | [Implementation roadmap](08-implementation-roadmap.md) | In what order, behind which gates? |

## How to read a claim

| Label | Meaning |
|---|---|
| **Verified** | Read in this repository, in a cloned repository, or in the cited primary source, on 22.12.2026 |
| **Reported** | Stated by a third party, not confirmed by Ankora |
| **Assumption** | Believed, not confirmed. Doc 07 or a named person must settle it |
| **Proposal** | A design choice made here, open to change until approved |

## Scope limits that hold in every document

- Only client accounts and activities that were explicitly authorized.
- The phone's owner consents on the phone itself and can stop at any time.
- Sensitive services (banking, payments, account recovery, government identity) are
  supported and on by default. The phone's owner sees them listed before consenting, and
  the client can switch any of them off.
- This is not a way around multi-factor authentication. Where a service offers
  Ankora its own user, that is the right solution and this feature is not used.
- The repository is public. No secret, client name or phone number belongs in
  this directory.
