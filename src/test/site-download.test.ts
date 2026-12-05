// Tests for GET /api/site/download (Phase 2A): the handler with an
// injected fake Supabase client — auth, ownership, and a real ZIP of the
// rendered site. No live database, no network.
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildFxJs } from "../../backend/src/site/build.js";
import { fakeTestKey } from "./fake-stripe-key";
import { createDownloadHandler, defaultFetchPhoto, specForAvailableKit } from "../lib/site-download.server";
import type {
  DbResult,
  SubmissionQueryBuilder,
  SubmissionsDb,
  SubmissionTable,
} from "../lib/site-submissions.server";
import { northsidePlan } from "./northside-plan-fixture";

type Row = Record<string, unknown>;
const FAKE_JPEG = new TextEncoder().encode("fake-jpeg-bytes");

// Minimal fake Supabase client: only the chain the download handler
// uses (from().select().eq().maybeSingle()), plus upsert() on
// forge_site_payment_keys for the Stripe-key helpers.
class FakeQuery implements SubmissionQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  private kind: "select" | "insert" | "update" | "upsert" = "select";
  private values: Row | Row[] | null = null;
  private onConflict: string | null = null;

  constructor(private rows: Row[]) {}

  select(): SubmissionQueryBuilder {
    return this;
  }
  insert(values?: Row | Row[]): SubmissionQueryBuilder {
    this.kind = "insert";
    this.values = values ?? null;
    return this;
  }
  update(values?: Row): SubmissionQueryBuilder {
    this.kind = "update";
    this.values = values ?? null;
    return this;
  }
  upsert(values: Row | Row[], options?: { onConflict?: string }): SubmissionQueryBuilder {
    this.kind = "upsert";
    this.values = values;
    this.onConflict = options?.onConflict ?? null;
    return this;
  }
  eq(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, value });
    return this;
  }
  gte(): SubmissionQueryBuilder {
    return this;
  }
  order(): SubmissionQueryBuilder {
    return this;
  }
  limit(): SubmissionQueryBuilder {
    return this;
  }
  private filtered(): Row[] {
    return this.rows.filter((r) => this.filters.every((f) => r[f.col] === f.value));
  }
  private exec(): DbResult {
    if (this.kind === "upsert") {
      const out = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const existing = this.onConflict
          ? this.rows.find((r) => r[this.onConflict as string] === v[this.onConflict as string])
          : undefined;
        if (existing) {
          Object.assign(existing, v);
          return existing;
        }
        const row: Row = { ...v, id: `row-${this.rows.length + 1}` };
        this.rows.push(row);
        return row;
      });
      return { data: out, error: null };
    }
    return { data: this.filtered(), error: null };
  }
  async maybeSingle(): Promise<DbResult> {
    const r = this.exec();
    return { data: (r.data as Row[] | null)?.[0] ?? null, error: null };
  }
  async single(): Promise<DbResult> {
    const r = this.exec();
    return { data: (r.data as Row[] | null)?.[0] ?? null, error: null };
  }
  then<TResult1 = DbResult, TResult2 = never>(
    onfulfilled?: ((value: DbResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    const r = this.exec();
    const data = (r.data as Row[] | null) ?? [];
    return Promise.resolve({ data, error: null, count: data.length }).then(
      onfulfilled,
      onrejected,
    );
  }
}

class FakeDb implements SubmissionsDb {
  paymentKeys: Row[] = [];

  constructor(private projects: Row[], paymentKeys: Row[] = []) {
    this.paymentKeys = paymentKeys;
  }

  private tableFor(rows: Row[]): SubmissionTable {
    return {
      select: () => new FakeQuery(rows),
      insert: (values: Row | Row[]) => new FakeQuery(rows).insert(values),
      update: (values: Row) => new FakeQuery(rows).update(values),
      upsert: (values: Row | Row[], options?: { onConflict?: string }) =>
        new FakeQuery(rows).upsert(values, options),
    };
  }

  from(table: string): SubmissionTable {
    if (table === "forge_site_payment_keys") return this.tableFor(this.paymentKeys);
    if (table !== "forge_projects") throw new Error(`unexpected table ${table}`);
    return this.tableFor(this.projects);
  }
}

const projectRow = (overrides: Partial<Row> = {}): Row => ({
  id: "proj-1",
  user_id: "user-1",
  name: "Northside Bike Works",
  plan: northsidePlan(),
  ...overrides,
});

const authenticate = async (token: string): Promise<string | null> =>
  token === "token-1" ? "user-1" : token === "token-2" ? "user-2" : null;

const handlerWith = (projects: Row[], fetchPhoto?: (url: string) => Promise<Uint8Array | null>, extra: Record<string, unknown> = {}, paymentKeys: Row[] = []) =>
  createDownloadHandler({
    db: new FakeDb(projects, paymentKeys),
    authenticate,
    fetchPhoto: fetchPhoto ?? (async () => FAKE_JPEG),
    ...extra,
  });

const get = (handler: (r: Request) => Promise<Response>, projectId: string, token?: string) =>
  handler(
    new Request(`http://localhost/api/site/download?projectId=${encodeURIComponent(projectId)}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
  );

describe("specForAvailableKit — effects kit missing in the bundled runtime", () => {
  const subtle = { design: { motion: "subtle" } };
  it("refuses to build when the kit did not load instead of degrading to motionless", () => {
    // 2026-12-01: the old behaviour degraded motion to "none" and
    // shipped a motionless site — that is how both live sites ended
    // up with no effects at all. A missing kit is a failed build.
    expect(() => specForAvailableKit(subtle, "")).toThrow(/without transitions/);
    expect(subtle.design.motion).toBe("subtle");
  });
  it("keeps motion when the kit loaded", () => {
    expect(specForAvailableKit(subtle, "/* fx kit */")).toBe(subtle);
  });
  it("keeps a spec even when its motion says none — plan-to-spec never emits none now", () => {
    const none = { design: { motion: "none" } };
    expect(specForAvailableKit(none, "/* fx kit */")).toBe(none);
  });
});

describe("fx-kit assets bundled (?raw) — motion ships in production", () => {
  it("buildFxJs returns the kit text in the bundled server", () => {
    const js = buildFxJs({ design: { motion: "subtle" } });
    expect(js).toContain("ForgeEffects");
    // The carousel runs the true Cudic touch spring (320/32).
    expect(js).toContain("-320 * (pos - target) - 32 * vel");
  });
  it("specForAvailableKit keeps motion when the bundled kit is present", () => {
    const subtle = { design: { motion: "subtle" } };
    expect(specForAvailableKit(subtle, buildFxJs(subtle))).toBe(subtle);
  });
});

describe("defaultFetchPhoto — the deploy/download photo downloader", () => {
  it("sends a User-Agent, so the photo libraries do not 403 it", async () => {
    // Live 2026-11-29: the deployed Northside site shipped with zero
    // images even though the Studio preview showed them — the finder
    // load-checks candidates WITH a User-Agent, but this downloader
    // fetched bare, so every download 403'd and every photo was
    // silently dropped from the spec.
    const seen: Array<Record<string, unknown>> = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers ?? {});
      return new Response("fake-bytes", { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const bytes = await defaultFetchPhoto("https://upload.wikimedia.org/x.jpg");
      expect(bytes).not.toBeNull();
      expect(new TextDecoder().decode(bytes!)).toBe("fake-bytes");
      expect(seen[0]?.["User-Agent"]).toBe("ForgeAI-Studio/1.0");
    } finally {
      globalThis.fetch = orig;
    }
    // A failed download still returns null (photo dropped, not faked).
    globalThis.fetch = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
    try {
      expect(await defaultFetchPhoto("https://upload.wikimedia.org/x.jpg")).toBeNull();
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("GET /api/site/download", () => {
  it("returns 401 without a bearer token", async () => {
    const res = await get(handlerWith([projectRow()]), "proj-1");
    expect(res.status).toBe(401);
  });

  it("returns 401 for a token that signs in nobody", async () => {
    const res = await get(handlerWith([projectRow()]), "proj-1", "nope");
    expect(res.status).toBe(401);
  });

  it("returns 404 for an unknown project id", async () => {
    const res = await get(handlerWith([projectRow()]), "missing", "token-1");
    expect(res.status).toBe(404);
  });

  it("returns 404 when the caller does not own the project", async () => {
    const res = await get(handlerWith([projectRow()]), "proj-1", "token-2");
    expect(res.status).toBe(404);
  });

  it("returns 400 when the project has no website draft", async () => {
    const res = await get(
      handlerWith([projectRow({ plan: { businessName: "No pages here" } })]),
      "proj-1",
      "token-1",
    );
    expect(res.status).toBe(400);
  });

  it("returns a ZIP with the rendered site for the owner", async () => {
    const res = await get(handlerWith([projectRow()]), "proj-1", "token-1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toContain("northside-bike-works.zip");
    // R4: the built half of the gate ran on this real build and the
    // combined score rides in a header.
    expect(Number(res.headers.get("x-forge-built-score"))).toBeGreaterThanOrEqual(90);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const names = Object.keys(zip.files);
    expect(names).toContain("index.html");
    expect(names).toContain("contact.html");
    expect(names).toContain("js/app.js");
    expect(names).toContain("css/site.css");
    expect(names).toContain("assets/images/img-1.jpg");
    const index = await zip.file("index.html")!.async("string");
    expect(index).toContain('"siteKey":"proj-1"');
    expect(index).toContain('data-form-type="booking"');
    const photo = await zip.file("assets/images/img-1.jpg")!.async("uint8array");
    expect(Array.from(photo)).toEqual(Array.from(FAKE_JPEG));
    const siteJson = JSON.parse(await zip.file("site.json")!.async("string")) as {
      images: unknown[];
    };
    expect(siteJson.images.length).toBeGreaterThan(0);
    // Brand Motion (2026-12-05): the download ships agent-readable
    // build notes — an enriched README and an AGENTS.md — generated
    // from the spec, naming the business, the palette and the motion.
    expect(names).toContain("README.md");
    expect(names).toContain("AGENTS.md");
    const readme = await zip.file("README.md")!.async("string");
    expect(readme).toContain("Northside Bike Works");
    expect(readme).toMatch(/accent #[0-9a-f]{6}/i);
    expect(readme).toContain("## Motion");
    expect(readme).toContain("scene-assemble");
    const agents = await zip.file("AGENTS.md")!.async("string");
    expect(agents).toContain("# AGENTS.md — Northside Bike Works");
    expect(agents).toContain("## Motion system");
    expect(agents).toContain("scene-assemble");
  });

  it("still returns a ZIP when a photo will not download — the photo is dropped, not faked", async () => {
    const res = await get(
      handlerWith([projectRow()], async () => null),
      "proj-1",
      "token-1",
    );
    expect(res.status).toBe(200);
    // R4: the download is never blocked by the gate, but the header
    // shows the built score dropped — the hero photo never landed, so
    // built-shows-photos fails and the score falls below the good build.
    const good = await get(handlerWith([projectRow()]), "proj-1", "token-1");
    expect(Number(res.headers.get("x-forge-built-score"))).toBeLessThan(
      Number(good.headers.get("x-forge-built-score")),
    );
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const names = Object.keys(zip.files);
    expect(names.filter((n) => n.startsWith("assets/images/"))).toEqual([]);
    const siteJson = JSON.parse(await zip.file("site.json")!.async("string")) as {
      images: unknown[];
    };
    expect(siteJson.images).toEqual([]);
    const index = await zip.file("index.html")!.async("string");
    expect(index).not.toContain("assets/images/");
  });

  it("builds the site with payments configured when the key lives in forge_site_payment_keys", async () => {
    const res = await get(
      handlerWith([projectRow()], undefined, {}, [
        { project_id: "proj-1", stripe_secret_key: fakeTestKey() },
      ]),
      "proj-1",
      "token-1",
    );
    expect(res.status).toBe(200);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const index = await zip.file("index.html")!.async("string");
    expect(index).toContain('"paymentsConfigured":true');
    expect(index).not.toContain("sk_test_");
  });

  it("builds the site with payments not configured when the keys table is empty — the missing-table fallback", async () => {
    const res = await get(handlerWith([projectRow()]), "proj-1", "token-1");
    expect(res.status).toBe(200);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const index = await zip.file("index.html")!.async("string");
    expect(index).toContain('"paymentsConfigured":false');
  });

  it("renders the Turnstile widget in the ZIP only when TURNSTILE_SITE_KEY is configured", async () => {
    const withKey = await get(
      handlerWith([projectRow()], undefined, { turnstileSiteKey: "0x4AAAAAAAtest-key" }),
      "proj-1",
      "token-1",
    );
    expect(withKey.status).toBe(200);
    const zipWith = await JSZip.loadAsync(await withKey.arrayBuffer());
    const indexWith = await zipWith.file("index.html")!.async("string");
    expect(indexWith).toContain("cf-turnstile");
    expect(indexWith).toContain('data-sitekey="0x4AAAAAAAtest-key"');
    expect(indexWith).toContain("challenges.cloudflare.com/turnstile");

    const withoutKey = await get(handlerWith([projectRow()]), "proj-1", "token-1");
    expect(withoutKey.status).toBe(200);
    const zipWithout = await JSZip.loadAsync(await withoutKey.arrayBuffer());
    const indexWithout = await zipWithout.file("index.html")!.async("string");
    expect(indexWithout).not.toContain("cf-turnstile");
    expect(indexWithout).not.toContain("challenges.cloudflare.com/turnstile");
  });
});
