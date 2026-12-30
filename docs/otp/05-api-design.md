# 05. API design

**Proposal.** Nothing here is implemented.

## 1. The suggested endpoints, evaluated

| Suggested | Decision | Reason |
|---|---|---|
| `POST /api/otp/pairing/create` | **Server action** `createPairingSession` | Called by a signed-in portal screen, like every other portal change |
| `POST /api/otp/pairing/complete` | **Keep**, as `/api/otp/device/pairing/complete` | Called by a phone with no session |
| `GET /api/otp/devices` | **Server component** calling `listOtpDevices` | Only our own screens need it |
| `DELETE /api/otp/devices/{deviceId}` | **Server action** `revokeOtpDevice`, and `POST /api/otp/device/disconnect` for the phone itself | Two callers, one domain function |
| `POST /api/otp/messages` | **Keep**, as `/api/otp/device/messages` | The main device call |
| `GET /api/otp/active` | **Keep** | The screen polls while waiting. Metadata only |
| `GET /api/otp/{otpId}` | **Change to** `POST /api/otp/codes/{id}/reveal` | A GET can be prefetched, cached and logged. The vault uses POST for the same reason |
| `POST /api/otp/{otpId}/acknowledge` | **Keep**, as `/api/otp/codes/{id}/used` | Deletes the code. The name says what happens |

Device routes share the prefix `/api/otp/device/` so one guard and one structural test
cover them all.

## 2. Common rules

- JSON over HTTPS, `Cache-Control: no-store` on every response.
- Bodies are validated with zod. Unknown fields are refused.
- Times are ISO 8601 in UTC.
- Error body: `{ "error": "<code>" }`. Browser routes add the translated message.
- Errors never repeat request content.

**Authentication**

| Caller | Mechanism |
|---|---|
| Browser | Existing session, `openJsonRoute`, same-origin check |
| Android | `X-Ankora-Device`, `X-Ankora-Timestamp`, `X-Ankora-Nonce`, `X-Ankora-Signature` |
| iPhone | `Authorization: Bearer ank_otp_...` |
| Phone page, before pairing | Pairing token in the body |

A credential is never accepted in a URL.

## 3. Device endpoints

### `POST /api/otp/device/pairing/inspect`

Lets the phone show who is asking before consent. Does not consume the token.

```json
{ "token": "<pairing token>" }
```

```json
{
  "clientName": "Example Ltd",
  "services": ["Example CRM"],
  "consentVersion": "2027-01-a",
  "expiresAt": "2027-01-10T09:10:00Z"
}
```

### `POST /api/otp/device/pairing/complete`

```json
{
  "token": "<pairing token>",
  "platform": "ANDROID",
  "consentVersion": "2027-01-a",
  "consentAccepted": true,
  "publicKey": "<base64url SPKI, Android only>",
  "appVersion": "1.0.0",
  "osVersion": "16"
}
```

`201`:

```json
{
  "deviceId": "otpd_...",
  "status": "PENDING_TEST",
  "deviceToken": "ank_otp_... (iPhone only, returned once)",
  "config": { "version": 3, "rules": [] }
}
```

Refusals: `404 pairing_invalid` for an unknown, used or expired token, with no
distinction between them; `409 consent_outdated`; `429 rate_limited`.

### `POST /api/otp/device/messages`

```json
{
  "messageId": "<uuid, required on Android>",
  "sender": "ExampleCRM",
  "text": "Your Example CRM code is 000000",
  "receivedAt": "2027-01-10T09:12:04Z",
  "test": false
}
```

`sender` and `receivedAt` are optional for iPhone, because it is not yet proven that the
shortcut can supply them. `text` is at most 2,000 characters.

`202` in every authenticated case:

```json
{ "status": "accepted" }
```

`status` is `accepted`, `duplicate` or `ignored`. No reason is given for `ignored`: the
phone needs none, and a stolen credential would learn the rules from it. The code is never
echoed. A `test` message is checked, updates the device status and is then discarded.

| Status | Phone's behaviour |
|---|---|
| 202 | Erase the pending item |
| 400, 413 | Erase, do not retry |
| 401 `clock_skew`, with `serverTime` | Correct the offset, retry once |
| 401, 403 `consent_required`, 410 `device_revoked` | Stop sending. On 410 erase everything |
| 408, 429, 5xx, no network | Retry with backoff until 5 minutes from arrival, with the same `messageId` and a new nonce |

### `GET /api/otp/device/config`

Android fetches rules, latest app version and whether reception is on. It also serves as
the heartbeat. The signature covers an empty body.

```json
{
  "version": 3,
  "receiving": true,
  "minimumAppVersion": "1.0.0",
  "rules": [{ "senders": ["ExampleCRM"], "phrases": ["Example CRM"] }]
}
```

### `POST /api/otp/device/rotate`

Android sends a new public key, signed by the current one. The old key works for 10
more minutes.

### `POST /api/otp/device/disconnect`

The phone revokes itself. `204`, and repeating it is harmless.

### `POST /api/otp/device/manual`

Fallback from the phone page: the owner types a code for an open request.

```json
{ "token": "<request link token>", "code": "000000" }
```

The link is single use, tied to one request and valid until the request closes. It
returns `202`, or `404` when the request is closed.

## 4. Employee endpoints

### `GET /api/otp/active`

Open requests and live codes this employee may see. Polled every 3 seconds, only while
the page is visible and a request is open.

```json
{
  "requests": [
    {
      "id": "otpr_...", "clientId": "...", "service": "Example CRM",
      "status": "RECEIVED", "expiresAt": "2027-01-10T09:20:00Z",
      "code": { "id": "otpc_...", "expiresAt": "2027-01-10T09:17:04Z", "lowConfidence": false }
    }
  ]
}
```

### `POST /api/otp/codes/{id}/reveal`

Empty JSON body. The task, if one was named, is already on the request.

```json
{ "code": "000000", "expiresAt": "2027-01-10T09:17:04Z" }
```

For sensitive services: `409 client_confirmation_required` and `410` after the first reveal.
Otherwise: `401 unauthorized`, `403 step_up_required` with available methods (the vault's existing
shape), `404 not_found` for missing, not assigned or not permitted, `410 expired`,
`429 rate_limited`, `503 unavailable`.

### `POST /api/otp/codes/{id}/used`

Deletes the code and closes the request. `204`, repeatable.

## 5. Server actions

| Action | Actor |
|---|---|
| `enableOtp`, `disableOtp` | Client admin |
| `createSenderRule`, `updateSenderRule`, `deleteSenderRule` | Client admin approves. Ankora may prepare a draft |
| `confirmSensitiveCode` | Client admin |
| `createPairingSession`, `cancelPairingSession` | Client admin |
| `revokeOtpDevice` | Client admin, or an Ankora admin |
| `openOtpRequest`, `cancelOtpRequest` | Assigned employee with `otp.request` |

## 6. New permissions

| Permission | Super admin | Ankora admin | Employee | Client user |
|---|---|---|---|---|
| `otp.request` | Yes | Yes | Assigned clients | No |
| `otp.reveal` | Yes | Yes | Assigned clients | No |
| `otp.manage` | Yes | Yes | No | No |
| Portal management | No | No | No | Client `ADMIN` membership |

An Ankora admin can disconnect or pause, but cannot connect a phone or approve a service
for the client.

## 7. Limits, starting values

| Call | Limit |
|---|---|
| Pairing inspect and complete | 10 per address in 10 minutes |
| Device messages | 30 per device per hour |
| Open requests | 1 per employee and service, 20 per employee per hour |
| Reveals | 30 per employee per hour, counted from the audit trail |

Pilot data should set the final values.
