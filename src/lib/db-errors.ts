// Shared "the table does not exist yet" detection, so every layer
// names a missing migration the same way instead of leaking raw
// PostgREST text ("relation ... does not exist") to the owner.
//
// The live DB still lacks three tables until Ted applies the
// migrations: forge_project_shares, forge_connection_secrets /
// forge_connector_idempotency, forge_workflows / forge_workflow_runs.
// A call that fails only because its table is missing must say so
// plainly — the fix is the migration, not the connection — and never
// surface the raw database error.

/** True when a Supabase error means the table does not exist yet
 *  (migration pending). Anything else is a real failure. */
export function isMissingTableError(error: { message: string } | null | undefined): boolean {
  if (!error) return false;
  return /does not exist/i.test(error.message) || /42P01/.test(error.message);
}

/**
 * Thrown when a database call fails because its table does not exist
 * yet (migration pending). Callers catch this by type and answer
 * with the plain-language migration message for their surface —
 * never the raw database text, which this error deliberately does
 * not carry as its message.
 */
export class MissingTableError extends Error {
  readonly table: string;
  constructor(table: string) {
    super(`Table ${table} does not exist yet (migration pending).`);
    this.name = "MissingTableError";
    this.table = table;
  }
}

/** Plain-language answer when Slack storage is unavailable because
 *  the connections migration has not been applied. */
export const CONNECTIONS_MIGRATION_MESSAGE =
  "Slack storage is not set up yet — the connections migration has not been applied.";

/** Plain-language answer when sharing is unavailable because the
 *  project-sharing migration has not been applied. */
export const SHARING_MIGRATION_MESSAGE =
  "Sharing is not set up yet — the project-sharing migration has not been applied.";
