import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { redactSharedPlan } from "@/lib/api";

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

// Project sharing (2026-12-02): the share feature is only as safe as its
// migration. These tests read the migration file itself and pin the rules
// that make a link read-only, expiring and revocable: RLS on the table,
// owner-only policies, a narrow RPC projection, and no public access to
// the raw tokens. Ted applies this migration in the live database; the
// app code must never work around it.

const SQL = readFileSync("supabase/migrations/20261202_forge_project_sharing.sql", "utf8");

describe("project sharing migration", () => {
  it("creates the shares table with a high-entropy unique token", () => {
    expect(SQL).toContain("create table if not exists public.forge_project_shares");
    expect(SQL).toContain("token text not null unique");
    expect(SQL).toContain("check (char_length(token) between 32 and 128)");
    expect(SQL).toContain("expires_at timestamptz");
    expect(SQL).toContain("revoked_at timestamptz");
    expect(SQL).toContain("on delete cascade");
  });

  it("locks the table down with row-level security for owners only", () => {
    expect(SQL).toContain("enable row level security");
    expect(SQL).toContain("revoke all on public.forge_project_shares from anon, authenticated");
    expect(SQL).toContain("owner_id = auth.uid()");
    // The owner check also proves they own the project being shared.
    expect(SQL).toContain("where p.id = project_id and p.user_id = auth.uid()");
  });

  it("exposes shared projects only through a narrow read-only RPC", () => {
    expect(SQL).toContain(
      "create or replace function public.get_forge_shared_project(p_token text)",
    );
    expect(SQL).toContain("security definer");
    expect(SQL).toContain("s.revoked_at is null");
    expect(SQL).toContain("s.expires_at is null or s.expires_at > now()");
    expect(SQL).toContain(
      "grant execute on function public.get_forge_shared_project(text) to anon, authenticated",
    );
  });

  it("never returns the raw token or the owner id from the RPC projection", () => {
    const fn = SQL.slice(SQL.indexOf("create or replace function"));
    // The token appears in the WHERE clause (that is the lookup itself);
    // it must not appear in the jsonb projection that is returned.
    const projection = fn.slice(
      fn.indexOf("jsonb_build_object"),
      fn.indexOf("from public.forge_project_shares"),
    );
    expect(projection).not.toContain("token");
    expect(fn).not.toContain("owner_id");
    for (const field of [
      "'id'",
      "'name'",
      "'brief'",
      "'category'",
      "'stage'",
      "'plan'",
      "'shared_at'",
      "'expires_at'",
    ]) {
      expect(fn).toContain(field);
    }
  });

  it("redacts the owner's raw request facts and design internals from the shared plan (R36)", () => {
    const fn = SQL.slice(SQL.indexOf("create or replace function"));
    const projection = fn.slice(
      fn.indexOf("jsonb_build_object"),
      fn.indexOf("from public.forge_project_shares"),
    );
    // The plan leaves the database without `request` (phone numbers,
    // emails, prices, internal notes from the brief) or `design`.
    expect(projection).toContain("p.plan - 'request' - 'design'");
    expect(projection).not.toContain("'plan', p.plan,");
  });
});

// The client-side mirror of the SQL redaction (R36): getSharedProject
// strips the same keys, so a live database still running the
// pre-redaction migration cannot leak the request through this path.
describe("redactSharedPlan", () => {
  it("strips request and design, keeps the generated summary", () => {
    const plan = {
      businessName: "Northside Bike Works",
      request: { name: "Northside", facts: "Call 555-123-4567, owner@email.com" },
      design: { accent: "teal", layout: "editorial" },
      pages: [{ key: "home", label: "Home", sections: [] }],
      sections: [],
      store: { products: [{ title: "Tune-up", price: 45 }] },
    };
    const redacted = redactSharedPlan(plan);
    expect(redacted).not.toHaveProperty("request");
    expect(redacted).not.toHaveProperty("design");
    expect(redacted.businessName).toBe("Northside Bike Works");
    expect(redacted.pages).toEqual(plan.pages);
    expect(redacted.store).toEqual(plan.store);
    // The input is untouched — the redaction copies, never mutates.
    expect(plan.request).toBeDefined();
  });

  it("answers an empty object for a missing or non-object plan", () => {
    expect(redactSharedPlan(null)).toEqual({});
    expect(redactSharedPlan(undefined)).toEqual({});
  });
});
