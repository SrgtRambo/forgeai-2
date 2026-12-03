# Forge AI platform architecture

Forge AI is the builder and lifecycle manager. A generated deliverable is a separate product with its own deployment, runtime, data, users, and integrations. Forge AI must not silently become the customer's CRM, project manager, or database.

## Product lifecycle

1. **Brief and generate** — gather a structured business brief and create a typed product specification.
2. **Review and edit** — show assumptions, generated files, data model, permissions, and integration requirements before approval.
3. **Validate** — run product-specific checks, dependency/security checks, and generated-app tests in an isolated environment.
4. **Provision** — create a separate deployment and data resources for the generated product. Never reuse Forge AI's own application tables as customer-product storage.
5. **Connect** — customer explicitly authorizes each provider connection. Store provider credentials only on the server, scoped to an organization and product.
6. **Publish** — deploy only after an authorized human approves. Return the product's own URL and operational status.
7. **Operate** — version, monitor, back up, update, roll back, and disconnect integrations independently from Forge AI.

## Connector contract

A connector is a provider adapter, not a prompt instruction. Each implementation must define:

- Provider identity, supported capabilities, and minimum OAuth scopes.
- An authorization flow with state/PKCE validation and exact redirect URI matching.
- Server-side token exchange and encrypted token storage. Never expose access or refresh tokens to browser code, generated source, prompts, logs, or exported ZIP files.
- Organization, product, and user ownership checks on every operation.
- Explicit read/write capabilities, rate limits, pagination, retries, and provider error mapping.
- Disconnect/revoke behavior and token deletion.
- A test suite using mocked provider responses; no real customer credentials in tests.

A connector is not "available" until its OAuth/application credentials, callback URL, token storage, permission checks, and end-to-end tests are configured. Provider APIs, usage, and commercial terms may change; Forge AI must show any external fees rather than promising every integration is free forever.

## Current implementation boundary

- Forge AI projects and business profiles are stored in the Forge AI database under the signed-in owner's account.
- The project share feature is a read-only, expiring link. It does not grant edit access or organization membership.
- Real, working connections today are the owner's own Gmail and Google Calendar, connected per person from Studio (Foundable holds the tokens; Forge AI never sees them), plus a Slack incoming webhook saved server-side from Studio. `GET /api/connect/status` reports one row per catalog entry with live health: Google Workspace is the combined Gmail + Calendar row ("Gmail connected as …; Google Calendar not connected."), Slack reports connected only once a real post has succeeded through the webhook ("Slack webhook saved but not verified yet — send a test message to verify it." until then). Google Workspace and Slack are `available`; Microsoft 365 and HubSpot are planned only ("<Name> is not available yet — planned connector."). Owner-level Google OAuth starts in Foundable under Build → Tools → Integrations, not from Studio.
- Runnable workflows exist in the Studio panel (create from real connector actions only, enable/disable, manual Run, run log) — and every workflow carries `runnable` + `runnableReason`, which the panel renders verbatim. Live triggers: form, manual, webhook (secret token + URL shown once, at creation). Schedule only once CRON_SECRET is set in Foundable Secrets and an external caller hits `POST /api/workflows/cron` — there is no native Workers cron trigger. Email and record triggers are not live yet. A skipped run (conditions not met) is shown as skipped with its note, never as success; a run that needs a person carries a "Needs a person" badge. The workflow-specification builder still produces a document only; the document itself does not run.
- Generated apps can act through the owner's connections only via the app-action seam (`POST /api/apps/actions`, documented in `docs/APP_ACTION_CONTRACT.md`): `send-email`, `book-visit`, `post-slack`. The route calls the canonical dispatcher, which tries the owner-level connection first, then the owner's own connection, then the stored Slack webhook. A missing connection answers 409 with a plain "Connect … in Studio first." message, never a silent failure.
- Website deployment has a Vercel-specific path. The other product generators are not yet independently deployed multi-user applications.
- The current product exporters are starter deliverables, not a substitute for production provisioning, cloud persistence, backups, or access control.

## Next platform milestones

1. Organization and membership model with owner/admin/member/viewer roles and invitation lifecycle.
2. Provider-neutral deployment adapter and per-product environment/resource manifest.
3. Generated-app runtime templates with tenant-safe authentication, database migrations, backups, and audit events.
4. Connector SDK and first complete OAuth integration (selected based on customer demand and provider terms).
5. Per-product health, deployment history, rollback, and usage/cost visibility.
