# Forge AI platform-next changes

## Added

- Read-only project share links with 256-bit random tokens, a 14-day default expiry, and owner revocation of all active links for a project.
- A public share route that returns a read-only preview and a generic unavailable response for expired, revoked, or missing links.
- Database migration with row-level security. Public visitors cannot query the share table; the only public access path is a narrowly scoped read-only RPC.
- A provider-neutral connector contract and planning catalog for Google Workspace, Microsoft 365, Slack, and HubSpot. All entries remain `planned`; no OAuth credentials or live adapters are included.
- Platform architecture documentation covering tenant boundaries, server-only credentials, connector permissions, product provisioning, and lifecycle management.
- Renamed the former dashboard product to Work Management Systems and strengthened its generated specification and downloadable interactive task-board starter (create tasks, change status, search, priority filtering, browser-local persistence).

## Required setup

Apply `supabase/migrations/20261202_forge_project_sharing.sql` to the project's Supabase database before using share links. The application will otherwise show a database error when attempting to create a link.

## Not yet production-complete

- Share links are view-only and do not provide team membership or collaborative editing.
- Work-management starter data is stored in browser localStorage. It is not synchronized across employees or devices.
- The connector catalog is architecture scaffolding, not active integrations. Provider app credentials, OAuth callbacks, encrypted token storage, adapter implementations, and provider-specific tests are still required.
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
