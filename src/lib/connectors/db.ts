// The smallest slice of the Supabase client the connectors layer
// uses, so a fake can stand in for it in tests. The real client
// satisfies it structurally (routes cast serverBackend() to it, the
// same boundary cast the inbox/calendar routes use for SubmissionsDb).
import type { DbResult } from "../site-submissions.server";

export interface ConnectorQueryBuilder extends PromiseLike<DbResult> {
  eq(column: string, value: unknown): ConnectorQueryBuilder;
  select(columns?: string): ConnectorQueryBuilder;
  maybeSingle(): PromiseLike<DbResult>;
  single(): PromiseLike<DbResult>;
}

export interface ConnectorTable {
  select(columns?: string): ConnectorQueryBuilder;
  insert(values: Record<string, unknown> | Record<string, unknown>[]): ConnectorQueryBuilder;
  update(values: Record<string, unknown>): ConnectorQueryBuilder;
  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string },
  ): ConnectorQueryBuilder;
  delete(): ConnectorQueryBuilder;
}

export interface ConnectorsDb {
  from(table: string): ConnectorTable;
}
