// Tests for per-site customer accounts + Stripe payments (design doc §2C):
// pure validation/pricing, auth round-trip with a stubbed Supabase Auth,
// checkout with a stubbed Stripe client. No live database, no real
// Stripe key, no real network call to Stripe — the stub records the key
// it was given and would throw on any real URL.
import { describe, expect, it } from "vitest";
import { fakeLiveKey, fakeTestKey } from "./fake-stripe-key";
import {
  extractPricedItems,
  findPricedItem,
  isAllowedReturnUrl,
  parsePriceToCents,
  validateAuthInput,
  validateCheckoutInput,
} from "../lib/site-customer";
import {
  createCheckoutHandler,
  createCheckoutStatusHandler,
  createLoginHandler,
  createMySubmissionsHandler,
  createPaymentsKeyHandler,
  createSignupHandler,
  verifySiteCustomer,
  type CustomerHandlerDeps,
  type SiteCustomerAuth,
  type SiteCustomerUser,
  type StripeClientLike,
  type StripeSessionLike,
} from "../lib/site-customer.server";
import type {
  DbResult,
  SubmissionQueryBuilder,
  SubmissionsDb,
  SubmissionTable,
} from "../lib/site-submissions.server";

// ── Fake Supabase client (three tables) ────────────────────────────────
// Same chain shape as the submissions tests: from().select/insert/update()
// with eq/gte/order/limit, ending in maybeSingle()/single() or a bare await.

type Row = Record<string, unknown>;

class FakeQuery implements SubmissionQueryBuilder {
  private filters: Array<{ col: string; op: "eq" | "gte"; value: unknown }> = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private limitN: number | null = null;
  private onConflict: string | null = null;

  constructor(
    private db: FakeDb,
    private table: string,
    private kind: "select" | "insert" | "update" | "upsert",
    private values: Row | Row[] | null = null,
    onConflict: string | null = null,
  ) {
    this.onConflict = onConflict;
  }

  select(_columns?: string, _options?: { count?: string; head?: boolean }): SubmissionQueryBuilder {
    return this;
  }
  insert(values: Row | Row[]): SubmissionQueryBuilder {
    this.kind = "insert";
    this.values = values;
    return this;
  }
  update(values: Row): SubmissionQueryBuilder {
    this.kind = "update";
    this.values = values;
    return this;
  }
  upsert(values: Row | Row[], options?: { onConflict?: string }): SubmissionQueryBuilder {
    this.kind = "upsert";
    this.values = values;
    this.onConflict = options?.onConflict ?? null;
    return this;
  }
  eq(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, op: "eq", value });
    return this;
  }
  gte(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, op: "gte", value });
    return this;
  }
  order(column: string, options?: { ascending?: boolean }): SubmissionQueryBuilder {
    this.orderBy = { col: column, ascending: options?.ascending ?? true };
    return this;
  }
  limit(n: number): SubmissionQueryBuilder {
    this.limitN = n;
    return this;
  }

  private rows(): Row[] {
    if (this.table === "forge_projects") return this.db.projects;
    if (this.table === "forge_site_orders") return this.db.orders;
    if (this.table === "forge_site_payment_keys") return this.db.paymentKeys;
    return this.db.submissions;
  }
  private filtered(): Row[] {
    let out = this.rows().filter((r) =>
      this.filters.every((f) =>
        f.op === "eq" ? r[f.col] === f.value : String(r[f.col] ?? "") >= String(f.value),
      ),
    );
    if (this.orderBy) {
      const { col, ascending } = this.orderBy;
      out = [...out].sort((a, b) => {
        const cmp = String(a[col] ?? "").localeCompare(String(b[col] ?? ""));
        return ascending ? cmp : -cmp;
      });
    }
    if (this.limitN !== null) out = out.slice(0, this.limitN);
    return out;
  }

  private exec(): DbResult {
    if (this.kind === "insert") {
      const rows = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const row: Row = { ...v, id: `${this.table}-row-${++this.db.seq}`, created_at: "2026-11-28T12:00:00.000Z" };
        if (this.table === "forge_projects") this.db.projects.push(row);
        else if (this.table === "forge_site_orders") this.db.orders.push(row);
        else this.db.submissions.push(row);
        return row;
      });
      return { data: rows, error: null };
    }
    if (this.kind === "update") {
      const matched = this.filtered();
      for (const r of matched) Object.assign(r, this.values);
      return { data: matched, error: null };
    }
    if (this.kind === "upsert") {
      const target = this.rows();
      const out = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const existing = this.onConflict
          ? target.find((r) => r[this.onConflict as string] === v[this.onConflict as string])
          : undefined;
        if (existing) {
          Object.assign(existing, v);
          return existing;
        }
        const row: Row = { ...v, id: `${this.table}-row-${++this.db.seq}`, created_at: "2026-11-28T12:00:00.000Z" };
        target.push(row);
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
    const first = (r.data as Row[] | null)?.[0] ?? null;
    return first ? { data: first, error: null } : { data: null, error: { message: "No rows found" } };
  }
  then<TResult1 = DbResult, TResult2 = never>(
    onfulfilled?: ((value: DbResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.exec()).then(onfulfilled, onrejected);
  }
}

class FakeTable implements SubmissionTable {
  constructor(private db: FakeDb, private table: string) {}
  select(columns?: string, options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }): SubmissionQueryBuilder {
    return new FakeQuery(this.db, this.table, "select").select(columns, options);
  }
  insert(values: Row | Row[]): SubmissionQueryBuilder {
    return new FakeQuery(this.db, this.table, "insert", values);
  }
  update(values: Row): SubmissionQueryBuilder {
    return new FakeQuery(this.db, this.table, "update", values);
  }
  upsert(values: Row | Row[], options?: { onConflict?: string }): SubmissionQueryBuilder {
    return new FakeQuery(this.db, this.table, "upsert", values, options?.onConflict ?? null);
  }
}

class FakeDb implements SubmissionsDb {
  projects: Row[] = [];
  submissions: Row[] = [];
  orders: Row[] = [];
  paymentKeys: Row[] = [];
  seq = 0;
  from(table: string): SubmissionTable {
    return new FakeTable(this, table);
  }
}

// ── Fake Supabase Auth ──────────────────────────────────────────────────

class FakeAuth implements SiteCustomerAuth {
  users = new Map<string, SiteCustomerUser & { password: string }>();
  seq = 0;

  async createUser({ email, password, siteKey }: { email: string; password: string; siteKey: string }) {
    if (this.users.has(email.toLowerCase())) {
      return { user: null, error: { message: "User already registered" } };
    }
    const user: SiteCustomerUser & { password: string } = {
      id: `cust-${++this.seq}`,
      email,
      password,
      user_metadata: { siteKey, role: "site_customer" },
    };
    this.users.set(email.toLowerCase(), user);
    return { user, error: null };
  }

  async signIn({ email, password }: { email: string; password: string }) {
    const user = this.users.get(email.toLowerCase());
    if (!user || user.password !== password) {
      return { user: null, accessToken: null, error: { message: "Invalid login credentials" } };
    }
    return { user, accessToken: `token-${user.id}`, error: null };
  }

  async getUser(token: string) {
    const id = token.replace(/^token-/, "");
    const user = [...this.users.values()].find((u) => u.id === id);
    if (!user) return { user: null, error: { message: "User from sub claim in JWT does not exist" } };
    return { user, error: null };
  }
}

// ── Fake Stripe ─────────────────────────────────────────────────────────
// Records the key it was constructed with and never touches the network:
// there is no fetch in here at all, so a test that used a real key or a
// real URL would have nowhere to go.

class FakeStripe implements StripeClientLike {
  static keysUsed: string[] = [];
  /** Sessions live on the "account", shared by every client built from
   *  any key — like the real Stripe account the owner's key points at. */
  static sessions = new Map<string, StripeSessionLike>();
  seq = 0;

  constructor(private key: string) {
    FakeStripe.keysUsed.push(key);
  }

  checkout = {
    sessions: {
      create: async (params: Record<string, unknown>): Promise<StripeSessionLike> => {
        const line = (params.line_items as Array<Record<string, Record<string, unknown>>>)[0]!;
        const priceData = line.price_data as Record<string, unknown>;
        const id = `cs_test_${++this.seq}`;
        const session: StripeSessionLike = {
          id,
          url: `https://checkout.stripe.com/pay/${id}`,
          status: "open",
          payment_status: "unpaid",
          amount_total: priceData.unit_amount as number,
          currency: priceData.currency as string,
        };
        FakeStripe.sessions.set(id, session);
        return session;
      },
      retrieve: async (id: string): Promise<StripeSessionLike> => {
        const session = FakeStripe.sessions.get(id);
        if (!session) throw new Error("No such checkout session");
        return session;
      },
    },
  };
}

const TEST_KEY = fakeTestKey();

const OWNER = "owner-1";
const PROJECT = "proj-1";
const SITE_URL = "https://northside.example.com";

const PLAN = {
  pages: [
    {
      key: "home",
      label: "Home",
      sections: [
        {
          type: "services",
          title: "Services",
          body: "",
          items: [
            { title: "Bike tune-up", text: "Full service", price: "$49" },
            { title: "Monthly club", text: "Rides + repairs", price: "$19/mo" },
            { title: "Brake bleed", text: "Hydraulic brakes", price: "$29.50" },
          ],
          cta: null,
          imageQuery: null,
        },
      ],
    },
  ],
  sections: [],
};

function seedProject(db: FakeDb, over: Partial<Row> = {}) {
  db.projects.push({
    id: PROJECT, user_id: OWNER, name: "Northside Bike Works",
    plan: PLAN, live_url: SITE_URL, ...over,
  });
}

function seedSubmission(db: FakeDb, over: Partial<Row> = {}): Row {
  const row: Row = {
    id: `sub-${++db.seq}`, project_id: PROJECT, type: "booking", name: "Ana Ruiz",
    email: "ana@example.com", phone: null, message: "Tune-up please",
    booking_date: "2099-06-15", booking_time: "14:30", status: "new",
    created_at: "2026-11-28T11:00:00.000Z", ...over,
  };
  db.submissions.push(row);
  return row;
}

/** The concrete fake behind a handler's deps, for assertions. */
const fakeDb = (d: CustomerHandlerDeps): FakeDb => d.db as unknown as FakeDb;

function deps(over: Partial<CustomerHandlerDeps> = {}): CustomerHandlerDeps {
  const auth = new FakeAuth();
  const db = new FakeDb();
  seedProject(db);
  return {
    db,
    auth,
    authenticate: async (token: string) =>
      token === "token-owner" ? OWNER : token === "token-other" ? "other-1" : null,
    createStripeClient: async (key: string) => new FakeStripe(key),
    ...over,
  };
}

const postReq = (url: string, body: unknown, token?: string) =>
  new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
const getReq = (url: string, token?: string) =>
  new Request(url, {
    method: "GET",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });

const checkoutBody = {
  siteKey: PROJECT,
  planName: "Bike tune-up",
  amountCents: 4900,
  successUrl: `${SITE_URL}/thanks?session_id={CHECKOUT_SESSION_ID}`,
  cancelUrl: `${SITE_URL}/pricing`,
};

async function signupCustomer(d: CustomerHandlerDeps, email = "ana@example.com", password = "correct-horse") {
  const handle = createSignupHandler(d);
  const res = await handle(postReq("http://x/api/site/auth/signup", { siteKey: PROJECT, email, password }));
  expect(res.status).toBe(201);
  return res;
}

async function loginCustomer(d: CustomerHandlerDeps, email = "ana@example.com", password = "correct-horse") {
  const handle = createLoginHandler(d);
  const res = await handle(postReq("http://x/api/site/auth/login", { siteKey: PROJECT, email, password }));
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.accessToken as string;
}

// ── Pure validation + pricing ───────────────────────────────────────────

describe("validateAuthInput", () => {
  it("accepts a good signup/login body", () => {
    const r = validateAuthInput({ siteKey: PROJECT, email: "ana@example.com", password: "correct-horse" });
    expect(r.ok).toBe(true);
  });

  it("rejects a bad email, a short password, and a missing site key", () => {
    expect(validateAuthInput({ siteKey: PROJECT, email: "bad", password: "correct-horse" }))
      .toMatchObject({ ok: false, field: "email" });
    expect(validateAuthInput({ siteKey: PROJECT, email: "ana@example.com", password: "short" }))
      .toMatchObject({ ok: false, field: "password" });
    expect(validateAuthInput({ email: "ana@example.com", password: "correct-horse" }))
      .toMatchObject({ ok: false, field: "siteKey" });
  });
});

describe("parsePriceToCents", () => {
  it("parses plain and decimal prices", () => {
    expect(parsePriceToCents("$49")).toBe(4900);
    expect(parsePriceToCents("$29.50")).toBe(2950);
    expect(parsePriceToCents("19.99")).toBe(1999);
    expect(parsePriceToCents("$1,299.00")).toBe(129900);
  });

  it("returns null for free, ranges, and recurring prices — never a wrong sale", () => {
    expect(parsePriceToCents("Free")).toBe(null);
    expect(parsePriceToCents("$10–$20")).toBe(null);
    expect(parsePriceToCents("$19/mo")).toBe(null);
    expect(parsePriceToCents("$19 per month")).toBe(null);
    expect(parsePriceToCents("$199/yr")).toBe(null);
    expect(parsePriceToCents("")).toBe(null);
    expect(parsePriceToCents(null)).toBe(null);
  });
});

describe("extractPricedItems / findPricedItem", () => {
  it("finds one-time items and skips the monthly one", () => {
    expect(extractPricedItems(PLAN)).toEqual([
      { name: "Bike tune-up", amountCents: 4900 },
      { name: "Brake bleed", amountCents: 2950 },
    ]);
    expect(findPricedItem(PLAN, "bike tune-up", 4900)).toEqual({ name: "Bike tune-up", amountCents: 4900 });
    expect(findPricedItem(PLAN, "Bike tune-up", 4901)).toBe(null);
    expect(findPricedItem(PLAN, "Monthly club", 1900)).toBe(null);
    expect(findPricedItem(PLAN, "No such service", 4900)).toBe(null);
  });
});

describe("isAllowedReturnUrl", () => {
  it("accepts https on the live origin and localhost previews", () => {
    expect(isAllowedReturnUrl(`${SITE_URL}/thanks`, SITE_URL)).toBe(true);
    expect(isAllowedReturnUrl("http://localhost:3000/thanks", SITE_URL)).toBe(false);
    expect(isAllowedReturnUrl("http://localhost:3000/thanks", null)).toBe(true);
    expect(isAllowedReturnUrl("https://evil.example.com/x", SITE_URL)).toBe(false);
    expect(isAllowedReturnUrl("http://northside.example.com/x", SITE_URL)).toBe(false);
    expect(isAllowedReturnUrl("not-a-url", SITE_URL)).toBe(false);
  });
});

describe("validateCheckoutInput", () => {
  it("accepts a good checkout body and defaults currency to usd", () => {
    const r = validateCheckoutInput(checkoutBody);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.currency).toBe("usd");
  });

  it("rejects a non-integer or out-of-range amount and missing return URLs", () => {
    expect(validateCheckoutInput({ ...checkoutBody, amountCents: 49.5 })).toMatchObject({ ok: false, field: "amountCents" });
    expect(validateCheckoutInput({ ...checkoutBody, amountCents: 10 })).toMatchObject({ ok: false, field: "amountCents" });
    const { successUrl: _s, ...noSuccess } = checkoutBody;
    expect(validateCheckoutInput(noSuccess)).toMatchObject({ ok: false, field: "successUrl" });
  });
});

// ── Auth handlers ───────────────────────────────────────────────────────

describe("signup handler", () => {
  it("round-trips a signup: 201 with id and email, metadata stamped", async () => {
    const d = deps();
    const res = await signupCustomer(d);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.email).toBe("ana@example.com");
    const user = (d.auth as FakeAuth).users.get("ana@example.com")!;
    expect(user.user_metadata).toEqual({ siteKey: PROJECT, role: "site_customer" });
  });

  it("answers 409 for a duplicate email on the same site", async () => {
    const d = deps();
    await signupCustomer(d);
    const handle = createSignupHandler(d);
    const res = await handle(postReq("http://x/api/site/auth/signup", { siteKey: PROJECT, email: "ana@example.com", password: "another-pass" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("already exists");
  });

  it("answers the same 409 for an email that exists for another site — no leak of which site", async () => {
    const d = deps();
    fakeDb(d).projects.push({ id: "proj-2", user_id: OWNER, name: "Other", plan: PLAN, live_url: null });
    await signupCustomer(d);
    const handle = createSignupHandler(d);
    const first = await handle(postReq("http://x/api/site/auth/signup", { siteKey: "proj-2", email: "ana@example.com", password: "another-pass" }));
    expect(first.status).toBe(409);
    const second = await handle(postReq("http://x/api/site/auth/signup", { siteKey: PROJECT, email: "ana@example.com", password: "another-pass" }));
    expect(second.status).toBe(409);
    expect(await first.json()).toEqual(await second.json());
  });

  it("answers 404 for an unknown site key and 400 for a short password", async () => {
    const d = deps();
    const handle = createSignupHandler(d);
    const unknown = await handle(postReq("http://x/api/site/auth/signup", { siteKey: "nope", email: "ana@example.com", password: "correct-horse" }));
    expect(unknown.status).toBe(404);
    const short = await handle(postReq("http://x/api/site/auth/signup", { siteKey: PROJECT, email: "ana@example.com", password: "short" }));
    expect(short.status).toBe(400);
    expect(await short.json()).toMatchObject({ field: "password" });
  });
});

describe("login handler + verifier", () => {
  it("round-trips signup → login → token verifies for this site only", async () => {
    const d = deps();
    await signupCustomer(d);
    const token = await loginCustomer(d);
    expect(typeof token).toBe("string");
    expect(await verifySiteCustomer(d.auth, token, PROJECT)).toMatchObject({ email: "ana@example.com" });
    expect(await verifySiteCustomer(d.auth, token, "proj-2")).toBe(null);
    expect(await verifySiteCustomer(d.auth, "token-nonsense", PROJECT)).toBe(null);
  });

  it("answers 401 for a wrong password and for a user from another site — same body", async () => {
    const d = deps();
    fakeDb(d).projects.push({ id: "proj-2", user_id: OWNER, name: "Other", plan: PLAN, live_url: null });
    await signupCustomer(d);
    const handle = createLoginHandler(d);
    const wrongPass = await handle(postReq("http://x/api/site/auth/login", { siteKey: PROJECT, email: "ana@example.com", password: "wrong-password" }));
    expect(wrongPass.status).toBe(401);
    const wrongSite = await handle(postReq("http://x/api/site/auth/login", { siteKey: "proj-2", email: "ana@example.com", password: "correct-horse" }));
    // proj-2 exists but the account belongs to proj-1: still 401, and the
    // body must not say which check failed.
    expect(wrongSite.status).toBe(401);
    expect(await wrongPass.json()).toEqual(await wrongSite.json());
  });

  it("answers 404 for an unknown site key", async () => {
    const d = deps();
    await signupCustomer(d);
    const handle = createLoginHandler(d);
    const res = await handle(postReq("http://x/api/site/auth/login", { siteKey: "nope", email: "ana@example.com", password: "correct-horse" }));
    expect(res.status).toBe(404);
  });
});

describe("my-submissions handler", () => {
  it("returns only the signed-in customer's own rows for this site", async () => {
    const d = deps();
    await signupCustomer(d);
    seedSubmission(fakeDb(d));
    seedSubmission(fakeDb(d), { id: "sub-other", email: "someone-else@example.com", name: "Someone Else" });
    seedSubmission(fakeDb(d), { id: "sub-phone", email: null, phone: "555-1", name: "Phone Only" });
    const token = await loginCustomer(d);
    const handle = createMySubmissionsHandler(d);
    const res = await handle(getReq(`http://x/api/site/auth/my-submissions?siteKey=${PROJECT}`, token));
    expect(res.status).toBe(200);
    const { submissions } = await res.json();
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({ email: "ana@example.com", bookingDate: "2099-06-15" });
  });

  it("answers 401 without a token and for a wrong-site token", async () => {
    const d = deps();
    await signupCustomer(d);
    seedSubmission(fakeDb(d));
    const token = await loginCustomer(d);
    const handle = createMySubmissionsHandler(d);
    expect((await handle(getReq(`http://x/api/site/auth/my-submissions?siteKey=${PROJECT}`))).status).toBe(401);
    const wrongSite = await handle(getReq("http://x/api/site/auth/my-submissions?siteKey=proj-2", token));
    expect(wrongSite.status).toBe(401);
  });
});

// ── Checkout handlers ───────────────────────────────────────────────────

describe("checkout handler", () => {
  it("answers 503 with the honest message when no key is configured", async () => {
    const d = deps();
    const handle = createCheckoutHandler(d);
    const res = await handle(postReq("http://x/api/site/checkout", checkoutBody));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Payments are not set up yet.");
    expect(fakeDb(d).orders).toHaveLength(0);
  });

  it("creates a session with the owner's key, the right amount, and a guest order row — key never in the response", async () => {
    FakeStripe.keysUsed = [];
    const d = deps();
    fakeDb(d).paymentKeys.push({ project_id: PROJECT, stripe_secret_key: TEST_KEY });
    const handle = createCheckoutHandler(d);
    const res = await handle(postReq("http://x/api/site/checkout", checkoutBody));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toMatch(/^https:\/\/checkout\.stripe\.com\/pay\/cs_test_/);
    expect(typeof body.sessionId).toBe("string");
    expect(JSON.stringify(body)).not.toContain("sk_test_");
    expect(FakeStripe.keysUsed).toEqual([TEST_KEY]);
    expect(fakeDb(d).orders).toHaveLength(1);
    expect(fakeDb(d).orders[0]).toMatchObject({
      project_id: PROJECT, customer_id: null, stripe_session_id: body.sessionId,
      amount_cents: 4900, currency: "usd", status: "open",
    });
  });

  it("reads the key from forge_site_payment_keys — a key left on the project row is ignored", async () => {
    FakeStripe.keysUsed = [];
    const d = deps();
    fakeDb(d).paymentKeys.push({ project_id: PROJECT, stripe_secret_key: TEST_KEY });
    const handle = createCheckoutHandler(d);
    const res = await handle(postReq("http://x/api/site/checkout", checkoutBody));
    expect(res.status).toBe(200);
    expect(FakeStripe.keysUsed).toEqual([TEST_KEY]);

    // Legacy column only: the key sits on forge_projects and nothing is
    // in forge_site_payment_keys, so checkout still answers 503.
    const d2 = deps();
    (fakeDb(d2).projects[0] as Row).stripe_secret_key = TEST_KEY;
    const handle2 = createCheckoutHandler(d2);
    const legacy = await handle2(postReq("http://x/api/site/checkout", checkoutBody));
    expect(legacy.status).toBe(503);
    expect((await legacy.json()).error).toBe("Payments are not set up yet.");
    expect(fakeDb(d2).orders).toHaveLength(0);
    expect(FakeStripe.keysUsed).toEqual([TEST_KEY]);
  });

  it("attaches the signed-in customer's uid to the order", async () => {
    const d = deps();
    fakeDb(d).paymentKeys.push({ project_id: PROJECT, stripe_secret_key: TEST_KEY });
    await signupCustomer(d);
    const token = await loginCustomer(d);
    const handle = createCheckoutHandler(d);
    const res = await handle(postReq("http://x/api/site/checkout", checkoutBody, token));
    expect(res.status).toBe(200);
    const customer = (d.auth as FakeAuth).users.get("ana@example.com")!;
    expect(fakeDb(d).orders[0]).toMatchObject({ customer_id: customer.id });
  });

  it("refuses an amount that does not match the site's pricing, and a recurring price", async () => {
    const d = deps();
    fakeDb(d).paymentKeys.push({ project_id: PROJECT, stripe_secret_key: TEST_KEY });
    const handle = createCheckoutHandler(d);
    const wrongAmount = await handle(postReq("http://x/api/site/checkout", { ...checkoutBody, amountCents: 4901 }));
    expect(wrongAmount.status).toBe(400);
    expect(fakeDb(d).orders).toHaveLength(0);
    const monthly = await handle(postReq("http://x/api/site/checkout", { ...checkoutBody, planName: "Monthly club", amountCents: 1900 }));
    expect(monthly.status).toBe(400);
    const unknownPlan = await handle(postReq("http://x/api/site/checkout", { ...checkoutBody, planName: "No such service" }));
    expect(unknownPlan.status).toBe(400);
  });

  it("refuses a return URL on another origin when the site has a live URL, and 404s an unknown site", async () => {
    const d = deps();
    fakeDb(d).paymentKeys.push({ project_id: PROJECT, stripe_secret_key: TEST_KEY });
    const handle = createCheckoutHandler(d);
    const evil = await handle(postReq("http://x/api/site/checkout", { ...checkoutBody, successUrl: "https://evil.example.com/x" }));
    expect(evil.status).toBe(400);
    expect(await evil.json()).toMatchObject({ field: "successUrl" });
    const unknown = await handle(postReq("http://x/api/site/checkout", { ...checkoutBody, siteKey: "nope" }));
    expect(unknown.status).toBe(404);
  });
});

describe("checkout status handler", () => {
  it("returns paid/unpaid honestly from the owner's key, and records paid on the order", async () => {
    FakeStripe.sessions.clear();
    const d = deps();
    fakeDb(d).paymentKeys.push({ project_id: PROJECT, stripe_secret_key: TEST_KEY });
    const created = await createCheckoutHandler(d)(postReq("http://x/api/site/checkout", checkoutBody));
    const { sessionId } = await created.json();
    const handle = createCheckoutStatusHandler(d);
    const unpaid = await handle(getReq(`http://x/api/site/checkout/${sessionId}`));
    expect(unpaid.status).toBe(200);
    expect(await unpaid.json()).toMatchObject({ sessionId, status: "open", paymentStatus: "unpaid", amountTotal: 4900, currency: "usd" });
    expect(fakeDb(d).orders[0]).toMatchObject({ status: "open" });

    // The customer pays; Stripe now reports paid.
    FakeStripe.sessions.get(sessionId)!.payment_status = "paid";
    FakeStripe.sessions.get(sessionId)!.status = "complete";
    const paid = await handle(getReq(`http://x/api/site/checkout/${sessionId}`));
    expect(paid.status).toBe(200);
    expect(await paid.json()).toMatchObject({ sessionId, status: "paid", paymentStatus: "paid", amountTotal: 4900 });
    expect(fakeDb(d).orders[0]).toMatchObject({ status: "paid" });
  });

  it("answers 404 for an unknown session", async () => {
    const d = deps();
    const handle = createCheckoutStatusHandler(d);
    const res = await handle(getReq("http://x/api/site/checkout/cs_test_nope"));
    expect(res.status).toBe(404);
  });
});

// ── Payments-key handler (Studio) ───────────────────────────────────────

describe("payments-key handler", () => {
  const keyReq = (method: string, body?: unknown, token = "token-owner") =>
    new Request("http://x/api/site/payments-key", {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const getKeyReq = (projectId: string, token = "token-owner") =>
    new Request(`http://x/api/site/payments-key?projectId=${projectId}`, {
      method: "GET",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
  /** The project's row in forge_site_payment_keys, if one was written. */
  const keyRow = (d: CustomerHandlerDeps) =>
    fakeDb(d).paymentKeys.find((r) => r.project_id === PROJECT) as Row | undefined;

  it("GET answers only { paymentsConfigured } — the key never appears", async () => {
    const d = deps();
    fakeDb(d).paymentKeys.push({ project_id: PROJECT, stripe_secret_key: TEST_KEY });
    const handle = createPaymentsKeyHandler(d);
    const res = await handle(getKeyReq(PROJECT));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toBe(JSON.stringify({ paymentsConfigured: true }));
    expect(text).not.toContain("sk_test_");
    expect(text).not.toContain("stripe_secret_key");
  });

  it("owner sets a test key, then removes it; a live key is refused", async () => {
    const d = deps();
    const handle = createPaymentsKeyHandler(d);
    const set = await handle(keyReq("POST", { projectId: PROJECT, key: TEST_KEY }));
    expect(set.status).toBe(200);
    expect(await set.json()).toEqual({ paymentsConfigured: true });
    expect(keyRow(d)?.stripe_secret_key).toBe(TEST_KEY);

    const live = await handle(keyReq("POST", { projectId: PROJECT, key: fakeLiveKey() }));
    expect(live.status).toBe(400);
    expect(keyRow(d)?.stripe_secret_key).toBe(TEST_KEY);

    const removed = await handle(keyReq("POST", { projectId: PROJECT, remove: true }));
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ paymentsConfigured: false });
    expect(keyRow(d)?.stripe_secret_key).toBe(null);
  });

  it("non-owner gets 404 and no token gets 401", async () => {
    const d = deps();
    const handle = createPaymentsKeyHandler(d);
    const other = await handle(getKeyReq(PROJECT, "token-other"));
    expect(other.status).toBe(404);
    const anon = await handle(getKeyReq(PROJECT, ""));
    expect(anon.status).toBe(401);
    const setOther = await handle(keyReq("POST", { projectId: PROJECT, key: TEST_KEY }, "token-other"));
    expect(setOther.status).toBe(404);
    expect(keyRow(d)).toBeUndefined();
  });
});
