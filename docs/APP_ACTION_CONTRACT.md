# App-action contract

How a generated app acts through the owner's connected accounts — the
seam between the app generator and the connectors. The generated app
never talks to Gmail, Google Calendar, or Slack directly and never
holds a credential. It POSTs one action to Forge AI, which checks
ownership and delivers it through the owner's connection.

## Registry

`src/lib/connectors/app-actions.ts` exports `APP_ACTIONS`. These are
the ONLY actions a generated app may offer — every entry names a
connector that can really perform it today:

| id | needs | does |
| --- | --- | --- |
| `send-email` | `gmail` | Send one plain-text email as the owner's Gmail |
| `book-visit` | `google_calendar` | Create an event on the owner's Google Calendar |
| `post-slack` | `slack` | Post one message through the owner's saved Slack webhook |

There is no generic "create anything" action. Do not invent an action
id: the server answers 400 `That action is not one a connector can
perform.` for anything outside this table.

Each registry entry also carries `label`, `description`, and `fields`
(name, label, required, type, hint) so the generator can render the
form for that action without hard-coding field lists.

## Request

```
POST /api/apps/actions
Authorization: Bearer <the visitor's session token>
Content-Type: application/json

{
  "projectId": "00000000-0000-0000-0000-000000000000",
  "action": "send-email",
  "input": {
    "to": "ana@example.com",
    "subject": "Your booking is confirmed",
    "text": "Thanks — see you Thursday at 2pm."
  },
  "idempotencyKey": "optional-caller-key"
}
```

| action | input fields |
| --- | --- |
| `send-email` | `to` (email, required), `subject` (required, ≤200 chars), `text` (required, ≤2000 chars, HTML stripped) |
| `book-visit` | `summary` (required, ≤200 chars), `start` (required, ISO date-time), `end` (required, ISO date-time, after start), `description` (optional, ≤2000 chars), `attendeeEmail` (optional, valid email) |
| `post-slack` | `text` (required, ≤4000 chars, HTML stripped), `channel` (optional, ≤100 chars, e.g. `#general`) |

`idempotencyKey` is optional. When omitted the server derives a stable
key from `projectId` + `action` + `input`, so a retry or double-click
delivers once. When supplied it must be ≤200 characters with no spaces.

## Responses

Success — the action was delivered through the owner's connection:

```
200
{ "delivered": true, "providerId": "18d2…" }
```

`providerId` is the Gmail message id or the Calendar event id, or
`null` when the provider gives no id (Slack webhooks answer `ok` with
no id) or when the call was a repeat of an already-delivered action.

Not connected — the owner has not connected that app. Show the message
to the visitor as-is; it is plain language on purpose:

```
409
{ "error": "Connect Gmail in Studio first." }
```

The equivalents are `Connect Google Calendar in Studio first.` and
`Connect Slack in Studio first.`

Provider failure — the connection exists but the provider refused or
could not be reached:

```
502
{ "error": "Gmail could not send that email right now. Try again shortly." }
```

Other failures: `401` not signed in, `404` unknown project or not the
caller's project (the two are deliberately indistinguishable), `400`
missing/invalid field (with a `field` name).

## Client helper

```ts
import { callAppAction } from "@/lib/connectors/app-actions";

// Throws with the server's plain message (including the 409
// "Connect … in Studio first." message) when delivery fails.
const { delivered, providerId } = await callAppAction(
  projectId,
  "send-email",
  sessionToken,
  { to, subject, text },
);
```

The caller supplies the session token (from the signed-in session);
the helper never reads credentials itself.

## Dispatcher

`POST /api/apps/actions` validates ownership, then calls the
connectors layer's dispatcher (`src/lib/connectors/dispatch.ts`,
bound with the real fetchers in `dispatch.server.ts`) through a
small adapter in the route. The adapter translates this seam's
vocabulary to the dispatcher's — the generated app never sees this:

| this seam | the dispatcher |
| --- | --- |
| `send_email` | `send_email`, input `{ to, subject, text }` |
| `create_calendar_event` | `create_event`, input `{ summary, description?, startIso, endIso, attendeeEmail? }` |
| `post_slack` | `post_message`, input `{ channel?, text }` |

```ts
dispatchConnectorAction(
  { connector, action, input },
  { ownerUserId, sessionToken, idempotencyKey },
);
```

The dispatcher answers `{ ok: true, providerId? }` or
`{ ok: false, error, notConnected? }`; the route turns not-connected
into the 409 above and any other failure into a 502. Routing is
owner-level first (the Google/Slack account connected in Foundable
under Build → Tools → Integrations), falling back to the signed-in
owner's own Gmail/Calendar connection, then — for Slack — the stored
incoming webhook. A repeated idempotency key returns the first call's
provider id without calling the provider again (durable table
`forge_connector_idempotency`; the interactive path also passes the
key as the kit actionKey, so a retry sends or books nothing twice).
A repeated `"done"` answer is a success with `providerId: null`; a
repeated `"unknown"` answer is a 502, because the first delivery's
outcome is unknown.

- Gmail / Google Calendar go through the owner's connection
  (`myConnectionFetch` on the interactive path, `connectionFetch`
  on the owner path). A missing connection is never a silent
  failure: it is the 409 above.
- Slack posts to the owner's saved incoming-webhook URL
  (`forge_connection_secrets`, server-side only, never echoed back).
  Only `https://hooks.slack.com/` URLs can be saved.

## What is still not here

- Microsoft 365, HubSpot, and Google Workspace (Drive/Sheets) are
  planned connectors, not app actions. A generated app must not offer
  them.
- There is no app action that reads the owner's mailbox or calendar,
  lists anything, or acts as anyone but the project owner.
- The Slack webhook URL is stored only after migration
  `supabase/migrations/20261203_forge_connections.sql` is applied
  (canonical store `forge_connection_secrets`); until then saving a
  webhook answers 502 honestly.
