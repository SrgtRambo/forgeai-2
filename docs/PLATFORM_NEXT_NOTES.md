# Forge AI platform-next changes

## Added

- Read-only project share links with 256-bit random tokens, a 14-day default expiry, and owner revocation of all active links for a project.
- A public share route that returns a read-only preview and a generic unavailable response for expired, revoked, or missing links.
- Database migration with row-level security. Public visitors cannot query the share table; the only public access path is a narrowly scoped read-only RPC.
- A provider-neutral connector contract and planning catalog for Google Workspace, Microsoft 365, Slack, and HubSpot. Google Workspace (Gmail + Calendar) and Slack (incoming webhook) are `available` with live adapters; Microsoft 365 and HubSpot remain `planned`. The one stored provider credential is the Slack webhook URL in `forge_connection_secrets`.
- Studio connections panel: honest per-connector state from `GET /api/connect/status` (one row per catalog entry: `google-workspace` is the combined Gmail + Calendar row, `slack` is the webhook row, `microsoft-365` and `hubspot` are planned), falling back to the live per-user Gmail and Google Calendar checks when the status service does not answer. The status service's own wording is shown verbatim: Google not connected is "Google is not connected. Connect it in Foundable under Build → Tools → Integrations, or in Studio."; Slack not connected is "Slack is not connected. Paste an incoming-webhook URL in Studio, or connect Slack in Foundable."; a saved-but-unverified webhook is "Slack webhook saved but not verified yet — send a test message to verify it."; planned is "<Name> is not available yet — planned connector." Slack connects by an owner-only incoming-webhook URL, stored server-side only in the canonical `forge_connection_secrets` table (`POST/DELETE /api/connect/slack`) and never echoed back.
- Studio runnable-workflows panel: create a workflow from real connector actions only (`send_email`, `create_calendar_event`, `post_slack`), enable/disable toggle, manual Run, and a run log with per-step status, provider id, error, and the "Needs a person" badge — backed by `GET/POST /api/workflows`, `PATCH /api/workflows/:id`, `POST /api/workflows/:id/run`, `GET /api/workflows/:id/runs`. Every workflow carries `runnable` + `runnableReason`, rendered verbatim. Live triggers: form, manual, webhook (its secret token + URL are shown once, at creation). Schedule runs only once CRON_SECRET is set in Foundable Secrets and an external caller (cron-job.org / GitHub Actions) hits `POST /api/workflows/cron` — there is no native Workers cron trigger. Email and record triggers are not live yet ("Not live yet: no Gmail watch event reaches this app" / "Not live yet: no record-change events exist in this app to start a run."). A skipped run (conditions not met) is shown as skipped with its note, never as success.
- App-action seam for generated apps (`docs/APP_ACTION_CONTRACT.md`): registry `APP_ACTIONS` (`send-email`, `book-visit`, `post-slack`), client helper `callAppAction`, and `POST /api/apps/actions` (owner-checked, Bearer) answering `200 { delivered: true, providerId }`, `409 { error: "Connect Gmail in Studio first." }` (or the Calendar/Slack equivalent) when the owner has not connected that app, and `502` on provider failure. The route calls the connectors layer's canonical dispatcher (`src/lib/connectors/dispatch.ts`, bound in `dispatch.server.ts`) through an adapter that translates this seam's names to the dispatcher's (`create_calendar_event` → `create_event`, `post_slack` → `post_message`, `start`/`end` → `startIso`/`endIso`); the dispatcher tries the owner-level connection first, then the owner's own connection, then the stored Slack webhook, and dedupes retries by idempotency key.
- Platform architecture documentation covering tenant boundaries, server-only credentials, connector permissions, product provisioning, and lifecycle management.
- Renamed the former dashboard product to Work Management Systems and strengthened its generated specification and downloadable interactive task-board starter (create tasks, change status, search, priority filtering, browser-local persistence).

## Required setup

Apply `supabase/migrations/20261202_forge_project_sharing.sql` to the project's Supabase database before using share links. The application will otherwise show a database error when attempting to create a link.

## Not yet production-complete

- Share links are view-only and do not provide team membership or collaborative editing.
- Work-management starter data is stored in browser localStorage. It is not synchronized across employees or devices.
- The connector catalog is live for Google Workspace and Slack (adapters, health probes, dispatcher, and provider-specific tests all exist). Microsoft 365 and HubSpot are still planned-only: provider app credentials, OAuth callbacks, encrypted token storage, adapter implementations, and provider-specific tests are still required for those two.
- The connections panel's `GET /api/connect/status` endpoint, the workflows API, and the canonical dispatcher are all live. Until their migrations are applied (`supabase/migrations/20261203_forge_connections.sql` for the Slack webhook store + idempotency, `supabase/migrations/20261203_forge_workflows.sql` for workflows), the status and workflow calls answer 503 honestly and the panels fall back to the live per-user Gmail/Calendar checks / the "not live yet" notice instead of pretending.
- Schedule triggers need CRON_SECRET set in Foundable Secrets and an external cron caller — there is no native Workers cron trigger in this repo. Email and record triggers are not live yet.
- Slack webhook storage is `forge_connection_secrets` with `POST/DELETE /api/connect/slack` (migration `20261203_forge_connections.sql`). A duplicate first-draft store (`forge_connector_webhooks` + `POST /api/connect/slack-webhook`) was removed at integration and must not be re-added.
- Only the existing website path has a deployment integration. Other generated product types still need isolated production runtime provisioning, cloud databases, authentication, backups, and monitoring.

## Verification performed

Ported onto current HEAD (676ce1c) and verified on Node 24 with the
project's own checks — the source draft's build/tests were never run, so
nothing here rests on its word:

- Full test suite: 535/535 pass (37 files), including 25 new tests for
  sharing rules, product validation, the connector catalog, the
  starter-kit export, and the enabled categories.
- Typecheck clean (`tsc --noEmit`) and production build clean
  (`vite build`, Cloudflare Workers output).
- ESLint: zero errors on every line this port added or changed
  (checked per line against the diff). The touched files still carry
  pre-existing prettier violations from HEAD on untouched lines;
  those were left alone on purpose.
- Dev-server smoke test: `/share/<bad-token>` serves the read-only
  preview page (200); `POST /api/ai/forge-product` without a token
  returns 401; `/projects` and `/studio` return 200.
- One real bug found and fixed in the port: the source draft's social
  validator checked a `contentCalendar` key the prompt never asks for,
  so every social generation would have failed its own quality check.
  It now validates the prompted `calendar` key (accepting the older
  name as a fallback).
- Not verified live: an end-to-end generation with a real signed-in
  user (needs Foundable hosting and the live Supabase database), and
  the share-link flow against the live database (the migration must be
  applied by Ted first).
