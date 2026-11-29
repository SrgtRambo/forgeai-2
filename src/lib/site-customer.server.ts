// Server handlers for per-site customer accounts + Stripe payments
// (design doc §2C). Handler factories take their dependencies (a
// Supabase client, a Supabase Auth client, a Stripe client factory) so
// tests can inject fakes — serverBackend() and `new Stripe(key)` are
// never hard-coded inside the handler logic. The thin TanStack routes
// in src/routes/api/site/ wire the real ones.
//
// Customers are auth.users rows in Forge AI's own Supabase project,
// scoped by user_metadata = { siteKey, role: "site_customer" } — no
// per-site Supabase project. A token is never minted or accepted
// without the siteKey check: signup stamps the metadata, login verifies
// it, and every protected route re-verifies it with auth.getUser.
//
// Payments: the owner connects their own Stripe test key in Studio; it
// lives in forge_site_payment_keys, a separate table with no grants to
// anon/authenticated/public, read/written only through these server
// routes (readStripeKey / writeStripeKey below) and never returned by
// any API (the payments-key route answers only
// { paymentsConfigured: boolean }). The key is used server-side only,
// `new Stripe(key)` per request. No webhook verification in v1 —
// session status is confirmed server-side by looking the session up
// with the owner's key (design doc §2C).
import {
  findPricedItem,
  isAllowedReturnUrl,
  validateAuthInput,
  validateCheckoutInput,
} from "./site-customer";
import type { SubmissionsDb } from "./site-submissions.server";

/** The smallest slice of a Supabase Auth user these handlers use. */
export interface SiteCustomerUser {
  id: string;
  email: string | null;
  user_metadata: Record<string, unknown>;
}

/** The smallest slice of Supabase Auth these handlers use, so a fake can
 *  stand in for it in tests. The real client satisfies it structurally. */
export interface SiteCustomerAuth {
  createUser(args: { email: string; password: string; siteKey: string }): Promise<{
    user: SiteCustomerUser | null;
    error: { message: string } | null;
  }>;
  signIn(args: { email: string; password: string }): Promise<{
    user: SiteCustomerUser | null;
    accessToken: string | null;
    error: { message: string } | null;
  }>;
  getUser(token: string): Promise<{
    user: SiteCustomerUser | null;
    error: { message: string } | null;
  }>;
}

/** The smallest slice of the Stripe client these handlers use. */
export interface StripeSessionLike {
  id: string;
  url: string | null;
  status?: string | null;
  payment_status?: string | null;
  amount_total?: number | null;
  currency?: string | null;
}

export interface StripeClientLike {
  checkout: {
    sessions: {
      create(params: Record<string, unknown>): Promise<StripeSessionLike>;
      retrieve(sessionId: string): Promise<StripeSessionLike>;
    };
  };
}

export interface CustomerHandlerDeps {
  db: SubmissionsDb;
  /** Supabase Auth (service-role client in the real routes). */
  auth: SiteCustomerAuth;
  /** The signed-in Studio owner's id for a bearer token, or null.
   *  Only the payments-key route needs it. */
  authenticate?: (token: string) => Promise<string | null>;
  /** Builds a Stripe client for the owner's key. Defaults to the real
   *  `stripe` package (dynamic import, so tests never load it); tests
   *  inject a stub that throws on any real network call. */
  createStripeClient?: (key: string) => Promise<StripeClientLike> | StripeClientLike;
  now?: () => Date;
}

/** Default Stripe client factory: `new Stripe(key)` per request, the
 *  same pattern the Replit backend uses. */
export async function defaultStripeClient(key: string): Promise<StripeClientLike> {
  const { default: Stripe } = await import("stripe");
  return new Stripe(key) as unknown as StripeClientLike;
}

/** The Forge AI app, where the Studio inbox lives. */
export const FORGE_APP_URL = "https://forgeai.foundable.app";

/** Default checkout endpoint for generated sites with a site key. */
export const DEFAULT_CHECKOUT_URL = `${FORGE_APP_URL}/api/site/checkout`;

/** Default auth endpoints for generated sites with a site key. */
export const DEFAULT_AUTH_URLS = {
  signup: `${FORGE_APP_URL}/api/site/auth/signup`,
  login: `${FORGE_APP_URL}/api/site/auth/login`,
  mySubmissions: `${FORGE_APP_URL}/api/site/auth/my-submissions`,
} as const;

/** The role marker stamped on every site-customer account. */
export const SITE_CUSTOMER_ROLE = "site_customer";

/** Test mode only for now: the Studio field labels test keys, and the
 *  server refuses anything else. A live key needs a deliberate later
 *  change (and a live-key cutover checklist), never a silent accept. */
export const STRIPE_TEST_KEY_PREFIX = "sk_test_";

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });

/** Generic failure body: never says whether a site key / project exists. */
const genericFailure = { error: "That request could not be completed." };

function bearerToken(request: Request): string | null {
  return /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

async function readJson(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function isSiteCustomer(user: SiteCustomerUser | null, siteKey: string): user is SiteCustomerUser {
  if (!user) return false;
  const meta = user.user_metadata ?? {};
  return meta.siteKey === siteKey && meta.role === SITE_CUSTOMER_ROLE;
}

/**
 * The shared verifier every protected Forge route for generated-site
 * customers uses: `auth.getUser(token)`, then the metadata siteKey +
 * role check. Returns the customer or null — a token for another site,
 * a Studio owner token, or a forged token all answer the same null.
 * Never throws for a bad token (an auth service failure is the
 * caller's 503, not a null).
 */
export async function verifySiteCustomer(
  auth: SiteCustomerAuth,
  token: string,
  siteKey: string,
): Promise<{ id: string; email: string | null } | null> {
  const { user, error } = await auth.getUser(token);
  if (error || !isSiteCustomer(user, siteKey)) return null;
  return { id: user.id, email: user.email };
}

/** The project row when it exists (any owner — customers are not owners),
 *  else null. The caller answers 404 with the generic body either way. */
async function findProject(
  db: SubmissionsDb,
  siteKey: string,
  columns: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await db
    .from("forge_projects")
    .select(columns)
    .eq("id", siteKey)
    .maybeSingle();
  if (error || !data) return null;
  return data as Record<string, unknown>;
}

/**
 * Read the owner's Stripe key for a project from forge_site_payment_keys.
 * Tolerant, never throws: no row, a missing table, or any error all
 * answer "" — the caller treats that as "payments not set up".
 */
export async function readStripeKey(db: SubmissionsDb, projectId: string): Promise<string> {
  try {
    const { data, error } = await db
      .from("forge_site_payment_keys")
      .select("stripe_secret_key")
      .eq("project_id", projectId)
      .maybeSingle();
    if (error || !data) return "";
    const key = (data as { stripe_secret_key?: unknown }).stripe_secret_key;
    return typeof key === "string" ? key.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Save (or clear, with a null key) the owner's Stripe key for a project
 * in forge_site_payment_keys. A null key upserts the null — the row is
 * not deleted, so the project keeps a key row that simply holds no key.
 * Returns { error } like the other db calls; the caller answers 503
 * on error.
 */
export async function writeStripeKey(
  db: SubmissionsDb,
  projectId: string,
  key: string | null,
): Promise<{ error: { message: string } | null }> {
  const { error } = await db
    .from("forge_site_payment_keys")
    .upsert(
      { project_id: projectId, stripe_secret_key: key, updated_at: new Date().toISOString() },
      { onConflict: "project_id" },
    )
    .select("project_id")
    .single();
  return { error };
}

/** POST /api/site/auth/signup { siteKey, email, password } */
export function createSignupHandler(deps: CustomerHandlerDeps) {
  return async function handleSignup(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const input = await readJson(request);
    if (input === null) return json(400, { error: "That request could not be read." });
    const checked = validateAuthInput(input);
    if (!checked.ok) return json(400, { error: checked.error, field: checked.field });
    const { siteKey, email, password } = checked.value;

    // Unknown key → 404 with the generic body: never leak which sites exist.
    if (!(await findProject(deps.db, siteKey, "id"))) {
      return json(404, genericFailure);
    }

    let created;
    try {
      created = await deps.auth.createUser({ email, password, siteKey });
    } catch {
      return json(503, { error: "The account could not be created right now. Try again shortly." });
    }
    if (created.error || !created.user) {
      const message = created.error?.message ?? "";
      // Duplicate email — for this site or any other — answers the same
      // 409 with the same words: the reply never says whether the email
      // exists for another site, only that an account with it exists.
      if (/already\s+(registered|exists)/i.test(message)) {
        return json(409, { error: "An account with this email already exists. Try signing in instead." });
      }
      return json(503, { error: "The account could not be created right now. Try again shortly." });
    }
    return json(201, { id: created.user.id, email: created.user.email });
  };
}

/** POST /api/site/auth/login { siteKey, email, password } */
export function createLoginHandler(deps: CustomerHandlerDeps) {
  return async function handleLogin(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const input = await readJson(request);
    if (input === null) return json(400, { error: "That request could not be read." });
    const checked = validateAuthInput(input);
    if (!checked.ok) return json(400, { error: checked.error, field: checked.field });
    const { siteKey, email, password } = checked.value;

    if (!(await findProject(deps.db, siteKey, "id"))) {
      return json(404, genericFailure);
    }

    // Wrong password, unknown email, and a right password for the WRONG
    // site all answer the same 401 with the same words — the reply never
    // says which check failed.
    const wrongSite = { error: "That email or password was not recognised for this site." };
    let signed;
    try {
      signed = await deps.auth.signIn({ email, password });
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (signed.error || !signed.user || !signed.accessToken) return json(401, wrongSite);
    if (!isSiteCustomer(signed.user, siteKey)) return json(401, wrongSite);
    return json(200, {
      accessToken: signed.accessToken,
      user: { id: signed.user.id, email: signed.user.email },
    });
  };
}

function submissionToResponse(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    type: row.type as "contact" | "booking",
    name: String(row.name ?? ""),
    email: (row.email as string | null) ?? null,
    phone: (row.phone as string | null) ?? null,
    message: String(row.message ?? ""),
    bookingDate: (row.booking_date as string | null) ?? null,
    bookingTime: (row.booking_time as string | null) ?? null,
    status: (row.status as string) ?? "new",
    createdAt: String(row.created_at ?? ""),
  };
}

/**
 * GET /api/site/auth/my-submissions?siteKey=… — the signed-in
 * customer's own submissions for that site ("My bookings"). The
 * owner-inbox route is NOT reused: a customer sees only rows whose
 * email matches their signed-in account, for this site only. (A
 * phone-only booking carries no email, so it cannot be matched to an
 * account — it stays visible to the owner in the Studio inbox only.)
 */
export function createMySubmissionsHandler(deps: CustomerHandlerDeps) {
  return async function handleMySubmissions(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Use GET." });
    const siteKey = new URL(request.url).searchParams.get("siteKey") ?? "";
    if (!siteKey) return json(400, { error: "Add the site to list submissions for.", field: "siteKey" });
    const token = bearerToken(request);
    if (!token) return json(401, { error: "Please sign in to see your bookings." });
    let customer: { id: string; email: string | null } | null;
    try {
      customer = await verifySiteCustomer(deps.auth, token, siteKey);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!customer) return json(401, { error: "Please sign in to see your bookings." });
    if (!(await findProject(deps.db, siteKey, "id"))) {
      return json(404, genericFailure);
    }
    const { data, error } = await deps.db
      .from("forge_site_submissions")
      .select("id, type, name, email, phone, message, booking_date, booking_time, status, created_at")
      .eq("project_id", siteKey)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      return json(503, { error: "Your bookings are unavailable right now. Try again shortly." });
    }
    const mine = ((data ?? []) as Record<string, unknown>[]).filter(
      (row) =>
        typeof customer.email === "string" &&
        typeof row.email === "string" &&
        row.email.toLowerCase() === customer.email.toLowerCase(),
    );
    return json(200, { submissions: mine.map(submissionToResponse) });
  };
}

/** POST /api/site/checkout { siteKey, planName, amountCents, currency?, successUrl, cancelUrl } */
export function createCheckoutHandler(deps: CustomerHandlerDeps) {
  const createStripeClient = deps.createStripeClient ?? defaultStripeClient;

  return async function handleCheckout(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const input = await readJson(request);
    if (input === null) return json(400, { error: "That request could not be read." });
    const checked = validateCheckoutInput(input);
    if (!checked.ok) return json(400, { error: checked.error, field: checked.field });
    const value = checked.value;

    // Unknown key → 404 with the generic body. The Stripe key lives in
    // forge_site_payment_keys and is read separately, server-side only;
    // it is never put in a response.
    const project = await findProject(
      deps.db,
      value.siteKey,
      "id, plan, live_url",
    );
    if (!project) return json(404, genericFailure);

    // The amount/plan must match something the site actually sells, at
    // the price the saved plan states — a client-supplied arbitrary
    // amount never becomes a charge.
    const item = findPricedItem(project.plan, value.planName, value.amountCents);
    if (!item) {
      return json(400, {
        error: "That price does not match anything this site sells.",
        field: "planName",
      });
    }
    const liveUrl = typeof project.live_url === "string" ? project.live_url : null;
    if (!isAllowedReturnUrl(value.successUrl, liveUrl)) {
      return json(400, { error: "That return page is not allowed for this site.", field: "successUrl" });
    }
    if (!isAllowedReturnUrl(value.cancelUrl, liveUrl)) {
      return json(400, { error: "That return page is not allowed for this site.", field: "cancelUrl" });
    }

    const stripeKey = await readStripeKey(deps.db, value.siteKey);
    if (!stripeKey) {
      // Same wording as the Replit backend: honest, no fake checkout.
      return json(503, { error: "Payments are not set up yet." });
    }

    // A signed-in customer is attached to the order; a guest checkout
    // (no token, or a token that does not verify for this site) records
    // a null customer_id. A bad token never blocks the purchase.
    let customerId: string | null = null;
    const token = bearerToken(request);
    if (token) {
      try {
        customerId = (await verifySiteCustomer(deps.auth, token, value.siteKey))?.id ?? null;
      } catch {
        customerId = null;
      }
    }

    let session: StripeSessionLike;
    try {
      const stripe = await createStripeClient(stripeKey);
      session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [
          {
            price_data: {
              currency: value.currency,
              product_data: { name: item.name },
              unit_amount: value.amountCents,
            },
            quantity: 1,
          },
        ],
        success_url: value.successUrl,
        cancel_url: value.cancelUrl,
        metadata: { siteKey: value.siteKey, project_id: value.siteKey },
      });
    } catch {
      return json(503, { error: "Payments could not be started. Check the site owner's Stripe key." });
    }
    if (!session?.id || !session.url) {
      return json(503, { error: "Payments could not be started. Try again shortly." });
    }

    // The order is bookkeeping: a failure to record it never blocks a
    // checkout Stripe already created — the session URL is still the
    // answer, and the status lookup can still find the session.
    const { error: orderError } = await deps.db
      .from("forge_site_orders")
      .insert({
        project_id: value.siteKey,
        customer_id: customerId,
        stripe_session_id: session.id,
        amount_cents: value.amountCents,
        currency: value.currency,
        status: session.status ?? "open",
      })
      .select("id")
      .single();
    if (orderError) {
      console.warn(`Checkout session ${session.id} for ${value.siteKey} was created but the order row was not recorded.`);
    }
    return json(200, { url: session.url, sessionId: session.id });
  };
}

/**
 * GET /api/site/checkout/:sessionId — session status, confirmed
 * server-side by looking the session up with the owner's key. The
 * order row proves the session belongs to this project; the answer is
 * honest about paid/unpaid. No webhook verification in v1 (design doc
 * §2C): a per-owner webhook secret is future work.
 */
export function createCheckoutStatusHandler(deps: CustomerHandlerDeps) {
  const createStripeClient = deps.createStripeClient ?? defaultStripeClient;

  return async function handleCheckoutStatus(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Use GET." });
    const sessionId = new URL(request.url).pathname.split("/").filter(Boolean).pop() ?? "";
    if (!sessionId || sessionId === "checkout") {
      return json(400, { error: "Add the checkout session to look up.", field: "sessionId" });
    }
    const { data: order, error: orderError } = await deps.db
      .from("forge_site_orders")
      .select("id, project_id, stripe_session_id, amount_cents, currency, status")
      .eq("stripe_session_id", sessionId)
      .maybeSingle();
    if (orderError || !order) return json(404, genericFailure);
    const orderRow = order as {
      project_id: string;
      stripe_session_id: string;
      amount_cents: number;
      currency: string;
      status: string;
    };
    const project = await findProject(deps.db, orderRow.project_id, "id");
    if (!project) return json(404, genericFailure);
    const stripeKey = await readStripeKey(deps.db, orderRow.project_id);
    if (!stripeKey) {
      return json(503, { error: "Payments are not set up yet." });
    }
    let session: StripeSessionLike;
    try {
      const stripe = await createStripeClient(stripeKey);
      session = await stripe.checkout.sessions.retrieve(sessionId);
    } catch {
      return json(503, { error: "That checkout could not be checked right now. Try again shortly." });
    }
    const status =
      session.payment_status === "paid" ? "paid" : (session.status ?? orderRow.status);
    // Best-effort: keep the recorded order in step with Stripe.
    try {
      await deps.db
        .from("forge_site_orders")
        .update({ status })
        .eq("stripe_session_id", sessionId)
        .select("id")
        .single();
    } catch {
      // The lookup answer is still correct without the update.
    }
    return json(200, {
      sessionId: session.id,
      status,
      paymentStatus: session.payment_status ?? null,
      amountTotal: session.amount_total ?? orderRow.amount_cents,
      currency: session.currency ?? orderRow.currency,
    });
  };
}

/** The project row when the caller owns it, else null (unknown project
 *  and not-the-owner answer identically: 404). */
async function ownedProject(db: SubmissionsDb, projectId: string, userId: string) {
  const { data, error } = await db
    .from("forge_projects")
    .select("id, user_id")
    .eq("id", projectId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { id: string; user_id: string };
  return row.user_id === userId ? row : null;
}

/**
 * GET /api/site/payments-key?projectId=… and POST /api/site/payments-key —
 * the Studio owner's Stripe test key, set and removed server-side.
 * GET answers only { paymentsConfigured: boolean }. POST accepts
 * { projectId, key } to set or { projectId, remove: true } / an empty
 * key to remove. The key itself is NEVER returned by any route — it
 * lives in forge_site_payment_keys, a separate table with no grants to
 * anon/authenticated/public, and every select on forge_projects
 * elsewhere in the app names its columns explicitly without it.
 * Test keys only (sk_test_…): a live key is refused with 400 until a
 * deliberate live-key cutover is done.
 */
export function createPaymentsKeyHandler(deps: CustomerHandlerDeps) {
  async function authenticate(request: Request): Promise<string | null> {
    const token = bearerToken(request);
    if (!token || !deps.authenticate) return null;
    return deps.authenticate(token);
  }

  return async function handlePaymentsKey(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "POST") {
      return json(405, { error: "Use GET or POST." });
    }
    let userId: string | null;
    try {
      userId = await authenticate(request);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to manage payments for this site." });

    if (request.method === "GET") {
      const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
      if (!projectId) return json(400, { error: "Add the project to check.", field: "projectId" });
      if (!(await ownedProject(deps.db, projectId, userId))) {
        return json(404, { error: "That project could not be found." });
      }
      const key = await readStripeKey(deps.db, projectId);
      return json(200, { paymentsConfigured: key.length > 0 });
    }

    // POST { projectId, key? | remove? }
    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const body = input as Record<string, unknown>;
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    if (!projectId) return json(400, { error: "Add the project to update.", field: "projectId" });
    if (!(await ownedProject(deps.db, projectId, userId))) {
      return json(404, { error: "That project could not be found." });
    }
    const remove = body.remove === true;
    const key = typeof body.key === "string" ? body.key.trim() : "";
    let next: string | null = null;
    if (!remove && key) {
      if (!key.startsWith(STRIPE_TEST_KEY_PREFIX)) {
        return json(400, {
          error: "Use a Stripe test key (sk_test_…). Live keys are not accepted yet.",
          field: "key",
        });
      }
      if (key.length > 200) {
        return json(400, { error: "That key does not look like a Stripe key.", field: "key" });
      }
      next = key;
    }
    const { error } = await writeStripeKey(deps.db, projectId, next);
    if (error) {
      return json(503, { error: "The Stripe key could not be saved right now. Try again shortly." });
    }
    return json(200, { paymentsConfigured: next !== null });
  };
}

// ── Real wiring for the thin TanStack routes ──────────────────────────
// The routes import only this: it builds the handler deps from the
// service-role client. The dynamic imports keep serverBackend() out of
// any bundle that only type-checks the handlers, and the tests never
// call this — they inject fakes instead.

/** The real Supabase Auth client, shaped for the handler factories.
 *  createUser stamps the siteKey + role metadata and confirms the
 *  account immediately (email_confirm) so the customer can sign in
 *  straight away — no confirmation email is sent in v1. */
export function realCustomerAuth(): SiteCustomerAuth {
  const backend = async () => (await import("./backend.server")).serverBackend();
  const toUser = (u: unknown): SiteCustomerUser | null => {
    if (!u || typeof u !== "object") return null;
    const row = u as { id: string; email?: string | null; user_metadata?: Record<string, unknown> };
    return { id: row.id, email: row.email ?? null, user_metadata: row.user_metadata ?? {} };
  };
  return {
    createUser: async ({ email, password, siteKey }) => {
      const { data, error } = await (await backend()).auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { siteKey, role: SITE_CUSTOMER_ROLE },
      });
      return { user: toUser(data.user), error: error ? { message: error.message } : null };
    },
    signIn: async ({ email, password }) => {
      const { data, error } = await (await backend()).auth.signInWithPassword({ email, password });
      return {
        user: toUser(data.user),
        accessToken: data.session?.access_token ?? null,
        error: error ? { message: error.message } : null,
      };
    },
    getUser: async (token) => {
      const { data, error } = await (await backend()).auth.getUser(token);
      return { user: toUser(data.user), error: error ? { message: error.message } : null };
    },
  };
}

/** Real handler deps: service-role db + auth, plus the owner-token
 *  check the payments-key route needs (same shape as the inbox route:
 *  a 5xx from the auth check throws so the caller answers 503). */
export async function realCustomerDeps(): Promise<CustomerHandlerDeps> {
  const { serverBackend } = await import("./backend.server");
  return {
    // Same boundary cast as the inbox route: the real client satisfies
    // SubmissionsDb structurally, but checking it inline blows TS's
    // instantiation-depth budget on Supabase's recursive generics.
    db: serverBackend() as unknown as SubmissionsDb,
    auth: realCustomerAuth(),
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
  };
}
