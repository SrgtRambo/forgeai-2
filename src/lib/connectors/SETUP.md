# Connectors — setup

What must exist, and where, for each real connector. Nothing here is
a secret to paste into chat: credentials are connected in Foundable
or pasted by the owner in Studio, and tokens are held by Foundable —
never in this website's database, never in code.

## Google (Gmail + Google Calendar) — available

**No new OAuth client for Jones to create.** Google is connected by
the owner in Foundable, not by this website:

1. In Foundable, open the Forge AI project → **Build → Tools →
   Integrations**.
2. Connect **Google** (Gmail / Google Calendar) as the owner and
   approve the scopes Foundable asks for.
3. That's it — no Google Cloud project, no client ID/secret, no
   redirect URI to configure on Jones's side. Foundable holds the
   tokens (`FOUNDABLE_CONNECT_URL` / `FOUNDABLE_CONNECT_KEY` are set
   by Foundable itself, not by Jones) and this website calls Gmail /
   Calendar through `connectionFetch` / `myConnectionFetch`
   (`src/lib/connections.server.ts` — Foundable-written, never edit).

The adapters need these Google scopes (see
`minimumScopes` in `catalog.ts`):

- `https://www.googleapis.com/auth/gmail.send` — sending mail
- `https://www.googleapis.com/auth/gmail.readonly` — health check
  (reads the profile address only)
- `https://www.googleapis.com/auth/calendar.events` — creating events
- `https://www.googleapis.com/auth/calendar.readonly` — health check
  (reads the calendar list only)

**Caveat, stated plainly:** which scopes Foundable's Google
integration actually requests is Foundable's choice, not this
website's. If `GET /api/connect/status` reports Gmail or Calendar
as not connected right after the owner connects Google in Foundable,
the likely cause is a missing scope on Foundable's side (or a lapsed
connection — reconnect it). The status endpoint says so honestly
instead of pretending to be connected. The fix would be in
Foundable's Google integration, or the owner reconnecting — there is
no OAuth client in this repo to adjust.

Per-user fallback: a signed-in owner can also connect their own
Gmail / Calendar through Studio (the `myConnections` flow); the
dispatcher uses that connection when the owner-level one is absent,
with an `actionKey` so retries send once.

## Slack — available (incoming webhook first)

Two paths, in priority order:

1. **Incoming webhook (the supported path, works today).** The owner
   creates it in Slack and pastes it in Studio:
   - In Slack: **Apps → Add apps → Incoming Webhooks** (or create a
     Slack app with Incoming Webhooks on) → **Add New Webhook to
     Workspace** → pick the channel → copy the URL
     (`https://hooks.slack.com/services/…`).
   - In Studio: paste the URL in the Slack connection card
     (`POST /api/connect/slack`). It is stored server-side in
     `forge_connection_secrets` and is **never returned to the
     browser, logged, or echoed back** — the save answer is only
     `{ saved: true, verified: false }`.
   - A saved webhook counts as **connected only after a real post
     through it succeeds** (`verified_at`). Until then the status
     endpoint reports it as "saved but not verified — send a test
     message to verify it." Send the test with
     `POST /api/connect/dispatch` (`{ connector: "slack", action:
     "post_message", input: { text: "…" } }`).
   - Removing it: `DELETE /api/connect/slack` (or delete the row).
   - Rotating it (if a URL leaks): revoke the old webhook in Slack
     first (Apps → Incoming Webhooks → remove it), then delete the
     stored URL here (`DELETE /api/connect/slack`), then create a
     fresh webhook in Slack and paste the new URL. Deleting it here
     alone does not stop posts through the old URL — a leaked webhook
     URL lets anyone post to that Slack channel until it is revoked
     in Slack.
2. **Foundable Slack connection (probed, not assumed).** If the owner
   also connects Slack in Foundable → Build → Tools → Integrations,
   the dispatcher tries `chat.postMessage` through it first and the
   health check uses `auth.test`. If no such connection exists, the
   webhook path is used silently. Nothing in this layer assumes a
   Foundable Slack connection exists.

**Not built — next step, if needed:** full Slack OAuth (a bot token
with `chat:write`, channel listing, reading messages, per-user
Slack). Anything beyond webhook posting needs that OAuth flow built
first; do not present Slack as able to read channels or DM users.

## Microsoft 365 and HubSpot — planned, not available

No adapter, no credentials, no connection flow. The catalog marks
them `planned` and the status endpoint reports them as not
connected. Do not add a connect button for them until an adapter
lands.

## Database — must be applied before Slack / dispatch go live

`supabase/migrations/20261203_forge_connections.sql` creates:

- `forge_connection_secrets` — the Slack webhook URL only
  (owner-only RLS; the server uses the service-role client and
  enforces the owner in the handler).
- `forge_connector_idempotency` — one row per logical send, so the
  owner-level path (which has no provider `actionKey`) still
  dedupes retries.

**Ted must apply this migration in the live Supabase database**
(Foundable applies migrations; Muse cannot). Until it is applied,
saving a Slack webhook and dispatcher idempotency both fail
honestly (502 / the send still goes through but is not recorded —
see `dispatch.ts`).

## Environment — nothing for Jones to set

- `FOUNDABLE_CONNECT_URL` / `FOUNDABLE_CONNECT_KEY` — set by
  Foundable. If they are absent, `connectionFetch` returns null and
  every Google/Slack health check honestly reports not connected.
- No Google client ID/secret, no Slack client ID/secret, no webhook
  URL in env or code. **Never hardcode a secret; never ask for a key
  in chat.**

## How to verify (no real credentials needed in tests)

- `GET /api/connect/status` (Bearer, owner) — live probes per
  connector: `{ connectors: [{ id, lifecycle, connected, account?,
  message? }] }`.
- Gmail: profile read → account is the Gmail address.
- Calendar: calendarList read → account is the primary calendar name.
- Slack: `auth.test` on a Foundable connection, else the stored
  webhook's verified state.
- Tests (`src/test/connectors-*.test.ts`) run everything against
  fakes — no real Google/Slack calls, no real credentials.
