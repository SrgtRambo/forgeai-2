// Tests for supabase/migrations/20261203_forge_workflows.sql.
//
// No Postgres is available in this cell, so validity is checked
// structurally, against the repo's migration style (the sharing and
// calendar-cache migrations): balanced parentheses, one statement
// per semicolon, the two tables + indexes + owner-only RLS + grants,
// and no CHECK constraints (Foundable's migration runner refuses
// them, SQLSTATE 0A000 — the run status values are validated in
// code instead).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const sql = readFileSync(
  resolve(__dirname, "../../supabase/migrations/20261203_forge_workflows.sql"),
  "utf8",
);

describe("20261203_forge_workflows.sql", () => {
  it("is balanced and splits into complete statements", () => {
    const stripped = sql
      .replace(/--[^\n]*/g, "")
      .replace(/'[^']*'/g, "''");
    let depth = 0;
    for (const ch of stripped) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
    const statements = stripped.split(";").map((s) => s.trim()).filter(Boolean);
    expect(statements.length).toBeGreaterThan(10);
    for (const s of statements) {
      expect(s).toMatch(/^(create table|create index|alter table|revoke|grant|drop policy|create policy)/i);
    }
  });

  it("creates both tables with the columns the runner reads/writes", () => {
    expect(sql).toMatch(/create table if not exists public\.forge_workflows \(/);
    expect(sql).toMatch(/create table if not exists public\.forge_workflow_runs \(/);
    for (const col of ["owner_id", "project_id", "definition jsonb", "webhook_token", "enabled boolean"]) {
      expect(sql).toContain(col);
    }
    for (const col of ["workflow_id", "status text", "trigger_kind", "payload_summary", "needs_attention", "steps jsonb", "started_at", "finished_at"]) {
      expect(sql).toContain(col);
    }
    expect(sql).toMatch(/references public\.forge_projects\(id\) on delete cascade/);
    expect(sql).toMatch(/references public\.forge_workflows\(id\) on delete cascade/);
    expect(sql).toMatch(/references auth\.users\(id\) on delete cascade/);
  });

  it("enables owner-only RLS and grants to authenticated, like the sharing migration", () => {
    expect(sql).toMatch(/alter table public\.forge_workflows enable row level security/);
    expect(sql).toMatch(/alter table public\.forge_workflow_runs enable row level security/);
    expect(sql).toMatch(/revoke all on public\.forge_workflows from anon, authenticated/);
    expect(sql).toMatch(/grant select, insert, update, delete on public\.forge_workflows to authenticated/);
    expect(sql).toMatch(/grant select, insert, update, delete on public\.forge_workflow_runs to authenticated/);
    expect(sql).toMatch(/owner_id = auth\.uid\(\)/);
  });

  it("has no CHECK constraints on the tables (Foundable's runner refuses them)", () => {
    // Policy WITH CHECK clauses are fine — only table CHECK
    // constraints are refused. So check the CREATE TABLE blocks.
    const tables = sql.match(/create table if not exists public\.\w+ \([\s\S]*?\n\);/g) ?? [];
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(table.toLowerCase()).not.toContain("check");
    }
  });

  it("indexes the lookup paths the runner uses", () => {
    expect(sql).toContain("forge_workflows_owner_idx");
    expect(sql).toContain("forge_workflows_project_idx");
    expect(sql).toContain("forge_workflow_runs_workflow_idx");
  });
});
