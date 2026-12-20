# Durable spend reservations — runbook (DEFERRED)

Status: the SQL was APPLIED to the shared live database on 2026-12-20 as drizzle/migrations/0018_activate_durable_spend_reservations_schema.sql. Code v153+ is saved, unpublished.

Until activated, production generation and edit chat under an active daily cap return 503
("Spend protection is not set up yet", nothing spent). This is intentional: fail closed.
Setting FORGE_DAILY_SPEND_CAP_USD=0 disables the cap and the guard (unmetered — not recommended).

Activation (needs explicit owner approval):
1. Rehearse docs/deferred/forge_spend_reservations.sql in a disposable PostgreSQL with synthetic rows
   (a forge_daily_spend table, two sessions): same request id twice -> replay_pending; settle twice -> already_settled;
   cap exactly met -> reserved, one micro over -> cap_exceeded; other owner / changed input -> binding_mismatch.
2. Copy the file into supabase/migrations/ as a dated migration and apply via a separate Build migration.
3. Publish the code version only after the migration is live.

Limits: results are not cached (a replay never resumes); a reservation whose run died is held at its ceiling
(never auto-released); ambiguous provider errors settle at the projected worst case; each run reserves the
per-generation ceiling (FORGE_GENERATION_COST_CAP_USD) up front, which lowers the number of concurrent runs
a nearly-full day admits. Settlement before UTC midnight or after lands on the reservation's own day.

## Grants (corrected)

Foundable requires **four** `service_role` table grants on a new table: `select`, `insert`, `update` and `delete`
(previously three, without `delete`). The SQL file now grants all four directly to `service_role` only, and still
revokes everything from `public`, `anon` and `authenticated`. The file stays in `docs/deferred/`; it is not in
`supabase/migrations` and has not been applied.
