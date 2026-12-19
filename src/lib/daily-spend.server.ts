// Daily spend cap for Forge AI generation (and edit chat): the
// per-generation ceiling (R6, GenerationCostBudget) stops one runaway
// run, but a bad day could still burn the owner's whole credit across
// many small runs. This cap bounds TOTAL generation spend per UTC day
// across all users and providers.
//
// Persistence: the ledger lives in Supabase, in the same shape as the
// usage claim (forge_claim_generation): one row per UTC day in
// `forge_daily_spend`, read and incremented through two small RPCs
// (`forge_daily_spend_total`, `forge_daily_spend_add` — see
// supabase/migrations/20261204_forge_daily_spend.sql). Disk and
// in-memory state were rejected: Foundable server functions run in
// isolates, so a file or a Map would reset on every deploy and would
// not be shared between concurrent runs — it would look enforced and
// not be. Supabase is the only store the codebase already treats as
// durable (serverBackend(), service-role key).
//
// Until Ted applies that migration the table does not exist, and the
// cap FAILS OPEN honestly: the store returns null (unknown), the
// budget reports enforced=false, generation proceeds, and the
// response's cost object says so (dailyCapEnforced: false) — the cap
// never blocks a generation it cannot measure, and never pretends to
// enforce when it does not. The same fail-open applies to a transient
// ledger failure: the count claim (20/hr, 500/day) is still the
// backstop, and the failure is logged instead of 503ing generation.
//
// Precision: the pre-attempt check reads today's total once at the
// start of the run and adds this run's spend locally, so two runs
// starting at the same moment can each pass the check and overshoot
// the cap by at most one generation's cost. The RPC add itself is
// atomic (one upsert), so the recorded total is always accurate even
// when enforcement overshoots slightly. A guardrail, not an invoice.
import { isMissingTableError } from "./db-errors";

/** Default maximum total generation spend per UTC day in USD. A
 *  normal generation costs ~$0.002–0.006 on DeepSeek, so $1.00 is
 *  ~165–500 generations a day — it binds at roughly the same point as
 *  the 500/day count cap at typical cost, and binds first when runs
 *  get expensive (retries, OpenAI fallback). The owner's $5
 *  OpenRouter credit lasts five full days at this burn. Configurable
 *  per deployment with FORGE_DAILY_SPEND_CAP_USD (see
 *  resolveDailySpendCapUsd), or per call through
 *  Deps.dailySpendCapUsd. */
export const DAILY_SPEND_CAP_USD = 1.0;
export const DAILY_SPEND_CAP_ENV = "FORGE_DAILY_SPEND_CAP_USD";

/** The cap in force: an explicit per-call override wins, then the env
 *  var, then the default. A missing, unparseable, or negative value
 *  falls back to the default; 0 is a real value (disabled/unlimited),
 *  mirroring resolveCostCapUsd. */
export function resolveDailySpendCapUsd(
  env: (name: string) => string | undefined,
  override?: number,
): number {
  if (typeof override === "number" && Number.isFinite(override) && override >= 0) return override;
  const raw = env(DAILY_SPEND_CAP_ENV)?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DAILY_SPEND_CAP_USD;
}

/** The UTC calendar day for a timestamp, "YYYY-MM-DD" — the ledger
 *  key. Generation spend is bounded per UTC day, matching the claim
 *  function's day boundary (date_trunc('day', now() at time zone
 *  'utc')). */
export function utcDayString(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** Whole seconds until the next UTC midnight — the Retry-After for a
 *  daily-cap 429, so the Studio waits until the cap actually resets
 *  instead of a fixed hour. */
export function secondsUntilUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - nowMs) / 1000));
}

/** Plain-language answer when the ledger is unavailable because the
 *  daily-spend migration has not been applied. */
export const DAILY_SPEND_MIGRATION_MESSAGE =
  "Daily spend tracking is not set up yet — the daily-spend migration has not been applied.";

/** The durable ledger behind the cap. Both reads return null when the
 *  total is unknown (table missing or the ledger failing) — never
 *  throw: the callers fail open. */
export interface DailySpendStore {
  /** Total recorded spend for the UTC day, or null when unknown. */
  spentToday(day: string): Promise<number | null>;
  /** Add a completed attempt's cost to the day and return the new
   *  total, or null when the write did not land. */
  addSpend(day: string, costUsd: number): Promise<number | null>;
}

/** The RPC shape the Supabase store needs — a plain function, so
 *  respond() can wrap serverBackend().rpc and tests can inject a
 *  fake without a client. */
export type DailySpendRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

/** Supabase-backed store: forge_daily_spend_total / forge_daily_spend_add.
 *  A missing table (migration pending) logs once per call and returns
 *  null — the cap is unenforced until the migration lands, never
 *  blocking generation. Any other ledger failure logs as an error and
 *  also returns null: the count claim is the backstop, and a down
 *  ledger must not 503 every generation. */
export function createSupabaseDailySpendStore(rpc: DailySpendRpc): DailySpendStore {
  const readTotal = async (fn: string, args: Record<string, unknown>): Promise<number | null> => {
    let data: unknown;
    let error: { message: string } | null;
    try {
      ({ data, error } = await rpc(fn, args));
    } catch (err) {
      console.error(`[ForgeAI] daily spend ${fn} failed:`, err instanceof Error ? err.message : String(err));
      return null;
    }
    if (error) {
      if (isMissingTableError(error)) {
        console.warn(`[ForgeAI] ${DAILY_SPEND_MIGRATION_MESSAGE}`);
      } else {
        console.error(`[ForgeAI] daily spend ${fn} failed: ${error.message}`);
      }
      return null;
    }
    const total = typeof data === "number" ? data : Number(data);
    return Number.isFinite(total) && total >= 0 ? total : null;
  };
  return {
    spentToday: (day) => readTotal("forge_daily_spend_total", { p_day: day }),
    addSpend: (day, costUsd) => readTotal("forge_daily_spend_add", { p_day: day, p_cost_usd: costUsd }),
  };
}

/** The daily spend budget for one run. Loaded once at the start of a
 *  generation (or edit) from the ledger, consulted before every paid
 *  attempt alongside the per-generation budget, and updated as this
 *  run's attempts land. `enforced` is false when the cap is disabled
 *  (0), when no store is wired, or when the ledger could not be read —
 *  in all three cases the run proceeds and says so in its cost
 *  object. */
export class DailySpendBudget {
  readonly capUsd: number;
  readonly day: string;
  /** Today's recorded spend when the run started, plus this run's
   *  recorded spend since. Null when unenforced. */
  spentUsd: number | null;
  private readonly store: DailySpendStore | null;

  /** Set only by DailySpendBudget.reserved: the cap was enforced atomically
   *  in the database by a reservation, so per-attempt checks and per-attempt
   *  ledger writes are replaced by one settlement at the end of the run. */
  private reservation: { guard: SpendGuard; ownerId: string; requestId: string; reservedUsd: number; baseUsd: number } | null = null;
  private actualUsd = 0;
  private pendingUsd = 0;
  private settled = false;

  private constructor(capUsd: number, day: string, spentUsd: number | null, store: DailySpendStore | null) {
    this.capUsd = capUsd;
    this.day = day;
    this.spentUsd = spentUsd;
    this.store = store;
  }

  /** Read today's total once. Never throws: any store failure yields
   *  an unenforced budget (see the module header). */
  static async load(capUsd: number, store: DailySpendStore | null | undefined, day: string): Promise<DailySpendBudget> {
    if (capUsd <= 0 || !store) return new DailySpendBudget(capUsd, day, null, null);
    let spent: number | null = null;
    try {
      spent = await store.spentToday(day);
    } catch (err) {
      console.error(`[ForgeAI] daily spend read failed:`, err instanceof Error ? err.message : String(err));
      spent = null;
    }
    // The store is kept even when the read failed: this run cannot
    // enforce without a starting total, but its spend is still
    // recorded, so the next run reads an accurate total.
    return new DailySpendBudget(capUsd, day, spent, store);
  }

  /** A budget backed by a confirmed durable reservation (see SpendGuard). */
  static reserved(capUsd: number, day: string, totalAfterReserveUsd: number, ctx: { guard: SpendGuard; ownerId: string; requestId: string; reservedUsd: number }): DailySpendBudget {
    const baseUsd = Math.max(0, totalAfterReserveUsd - ctx.reservedUsd);
    const b = new DailySpendBudget(capUsd, day, baseUsd, null);
    b.reservation = { ...ctx, baseUsd };
    return b;
  }

  get isReserved(): boolean { return this.reservation !== null; }

  /** Reserved mode only: a provider call is about to start. Until its usage
   *  is recorded (or the provider definitively refused), it counts at its
   *  projected worst case — an ambiguous timeout/error is never free. */
  beginAttempt(projectedUsd: number): void {
    if (this.reservation && projectedUsd > 0) this.pendingUsd = projectedUsd;
  }
  /** The provider definitively refused (429 / HTTP error): nothing was billed. */
  attemptRefused(): void { this.pendingUsd = 0; }

  /** Settle the reservation once: actual recorded usage plus any attempt
   *  left ambiguous. Idempotent; never throws; a failed settlement is
   *  logged and the reservation stays held (never auto-released). */
  async settle(): Promise<void> {
    const r = this.reservation;
    if (!r || this.settled) return;
    this.settled = true;
    try {
      const ok = await r.guard.settle({ day: this.day, requestId: r.requestId, ownerId: r.ownerId, actualUsd: this.actualUsd + this.pendingUsd });
      if (!ok) console.error("[ForgeAI] spend settlement did not land; the reservation stays held at its ceiling");
    } catch (err) {
      console.error("[ForgeAI] spend settlement failed:", err instanceof Error ? err.message : String(err));
    }
  }

  /** True only when the cap can actually bind this run. */
  get enforced(): boolean {
    return this.capUsd > 0 && this.spentUsd !== null;
  }

  /** True only when this paid attempt would push TODAY's total past
   *  the cap. `spentUsd` is the one authoritative accounted amount: the
   *  ledger total read at run start, replaced by the ledger's own total
   *  (or advanced locally when a write fails) each time this run records
   *  an attempt. It therefore ALREADY includes this run's recorded spend:
   *  never add the run's cumulative spend on top (that double-counted
   *  every retry). A $0 projection never trips it, nor does an
   *  unenforced budget. */
  wouldExceed(projectedUsd: number): boolean {
    if (this.reservation) return false; // the reservation already holds this run's ceiling
    if (!this.enforced || projectedUsd <= 0) return false;
    // Tolerance covers binary floating-point noise only (e.g. 0.1 + 0.2 > 0.3), far below one ledger unit ($0.000001).
    return (this.spentUsd as number) + projectedUsd - this.capUsd > 1e-9;
  }

  /** This run's charges whose ledger write failed (not in the ledger total). */
  private unpostedUsd = 0;
  private readonly recordedKeys = new Set<string>();

  /** Record a completed attempt's cost in the ledger. Free attempts
   *  ($0) are skipped — there is nothing to record. The write runs
   *  even when this run is unenforced (no starting total): the next
   *  run then reads an accurate total. The local total adopts the
   *  RPC's authoritative return when one comes back, else advances
   *  locally when a starting total is known. Never throws: a failed
   *  record is logged by the store, and the run continues. */
  async record(costUsd: number, attemptKey?: string): Promise<void> {
    if (this.reservation) {
      if (costUsd <= 0) { this.pendingUsd = 0; return; }
      if (attemptKey !== undefined) {
        if (this.recordedKeys.has(attemptKey)) return;
        this.recordedKeys.add(attemptKey);
      }
      this.pendingUsd = 0;
      this.actualUsd += costUsd;
      this.spentUsd = this.reservation.baseUsd + this.actualUsd;
      return;
    }
    if (this.capUsd <= 0 || !this.store || costUsd <= 0) return;
    // In-run replay guard: the same attempt key posts once. Keys are
    // minted by the run itself per real provider call, never taken from
    // a user. This does NOT dedupe across separate HTTP requests.
    if (attemptKey !== undefined) {
      if (this.recordedKeys.has(attemptKey)) return;
      this.recordedKeys.add(attemptKey);
    }
    const total = await this.store.addSpend(this.day, costUsd).catch(() => null);
    if (total !== null) {
      // The ledger total lacks any earlier charge whose write failed, so
      // those stay counted locally on top of it: a later success never
      // lowers the accounted amount, and nothing is counted twice.
      const next = total + this.unpostedUsd;
      this.spentUsd = this.spentUsd === null ? next : Math.max(this.spentUsd, next);
    } else {
      this.unpostedUsd += costUsd;
      if (this.spentUsd !== null) this.spentUsd += costUsd;
    }
  }
}

// ---------------------------------------------------------------------------
// Durable spend protection (SpendGuard).
//
// An atomic, service-only reserve/settle pair that runs under the daily
// ledger row lock (see docs/deferred/forge_spend_reservations.sql — DEFERRED,
// never auto-applied). A paid run first RESERVES its per-run cost ceiling
// against the day's cap, keyed by an owner-scoped logical request id bound
// to the endpoint and a hash of the normalized input. Provider calls happen
// only after a confirmed reservation. The same request id replayed from
// another request/isolate/concurrently never reaches a provider: it gets a
// pending/processed answer. Settlement replaces the reservation with the
// actual spend and is idempotent. This guard FAILS CLOSED: if it cannot be
// reached (missing schema, ledger error, lock timeout) no provider is called.
// Results are not cached, so a replay is never presented as a resume.
// ---------------------------------------------------------------------------

export type ReserveOutcome =
  | { status: "reserved"; totalUsd: number }
  | { status: "cap_exceeded"; totalUsd: number }
  | { status: "replay_pending" | "replay_settled" | "binding_mismatch" | "stale_day" }
  | { status: "unavailable"; reason: "missing_schema" | "busy" | "error" };

export interface SpendGuard {
  reserve(a: { day: string; requestId: string; ownerId: string; endpoint: string; inputHash: string; reserveUsd: number; capUsd: number }): Promise<ReserveOutcome>;
  /** Idempotent: true when settled now or already settled. */
  settle(a: { day: string; requestId: string; ownerId: string; actualUsd: number }): Promise<boolean>;
}

const MICRO = 1_000_000;
/** Whole ledger units (micro-dollars), rounded UP for reservations so a ceiling is never under-held. */
export function usdToMicroCeil(usd: number): number { return Math.max(0, Math.ceil(usd * MICRO - 1e-6)); }
export function usdToMicroRound(usd: number): number { return Math.max(0, Math.round(usd * MICRO)); }

export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function newRequestId(): string {
  return `r-${crypto.randomUUID().replace(/-/g, "")}`;
}

export async function hashSpendInput(endpoint: string, normalizedInput: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${endpoint}\n${normalizedInput}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Supabase-backed guard over forge_spend_reserve / forge_spend_settle. */
export function createSupabaseSpendGuard(rpc: DailySpendRpc): SpendGuard {
  return {
    async reserve(a) {
      let data: unknown; let error: { message: string } | null;
      try {
        ({ data, error } = await rpc("forge_spend_reserve", {
          p_day: a.day, p_request_id: a.requestId, p_owner: a.ownerId, p_endpoint: a.endpoint, p_input_hash: a.inputHash,
          p_reserve_micro: usdToMicroCeil(a.reserveUsd), p_cap_micro: usdToMicroRound(a.capUsd),
        }));
      } catch (err) {
        console.error("[ForgeAI] spend reserve failed:", err instanceof Error ? err.message : String(err));
        return { status: "unavailable", reason: "error" };
      }
      if (error) {
        const missing = isMissingTableError(error) || /could not find the function|PGRST202|42883/i.test(error.message);
        console.error(`[ForgeAI] spend reserve failed (${missing ? "schema missing" : "error"}): ${error.message}`);
        if (missing) return { status: "unavailable", reason: "missing_schema" };
        return { status: "unavailable", reason: /lock|timeout|55P03|40001|40P01|57014/i.test(error.message) ? "busy" : "error" };
      }
      const d = (data ?? {}) as { status?: unknown; total_micro?: unknown };
      const total = Number(d.total_micro) / MICRO;
      switch (d.status) {
        case "reserved": return Number.isFinite(total) ? { status: "reserved", totalUsd: total } : { status: "unavailable", reason: "error" };
        case "cap_exceeded": return { status: "cap_exceeded", totalUsd: Number.isFinite(total) ? total : 0 };
        case "replay_pending": case "replay_settled": case "binding_mismatch": case "stale_day": return { status: d.status };
        default: return { status: "unavailable", reason: "error" };
      }
    },
    async settle(a) {
      const { data, error } = await rpc("forge_spend_settle", {
        p_request_id: a.requestId, p_owner: a.ownerId, p_actual_micro: usdToMicroRound(a.actualUsd),
      });
      if (error) { console.error(`[ForgeAI] spend settle failed: ${error.message}`); return false; }
      const st = (data as { status?: unknown } | null)?.status;
      return st === "settled" || st === "already_settled";
    },
  };
}

export type SpendGate =
  | { kind: "unguarded" }
  | { kind: "budget"; daily: DailySpendBudget }
  | { kind: "refused"; status: number; body: Record<string, unknown>; headers?: Record<string, string> };

/** Reserve this run's ceiling before any provider call. Returns "unguarded"
 *  only when no guard is wired (tests with an explicit DI fake) or the daily
 *  cap is disabled (0). Every other failure refuses the run (fail closed). */
export async function gateSpend(o: {
  guard: SpendGuard | undefined; capUsd: number; nowMs: number; ownerId: string; endpoint: string;
  requestId: unknown; normalizedInput: string; reserveUsd: number;
}): Promise<SpendGate> {
  if (!o.guard || o.capUsd <= 0) return { kind: "unguarded" };
  if (o.requestId !== undefined && o.requestId !== null && (typeof o.requestId !== "string" || !REQUEST_ID_PATTERN.test(o.requestId))) {
    return { kind: "refused", status: 400, body: { error: "That request's id was not valid. Nothing was started and nothing was spent.", spendStarted: false } };
  }
  const requestId = typeof o.requestId === "string" ? o.requestId : newRequestId(); // no client id: atomic cap only, no replay protection
  const day = utcDayString(o.nowMs);
  const inputHash = await hashSpendInput(o.endpoint, o.normalizedInput);
  const out = await o.guard.reserve({ day, requestId, ownerId: o.ownerId, endpoint: o.endpoint, inputHash, reserveUsd: o.reserveUsd, capUsd: o.capUsd });
  switch (out.status) {
    case "reserved":
      return { kind: "budget", daily: DailySpendBudget.reserved(o.capUsd, day, out.totalUsd, { guard: o.guard, ownerId: o.ownerId, requestId, reservedUsd: o.reserveUsd }) };
    case "cap_exceeded":
      return { kind: "refused", status: 429, headers: { "Retry-After": String(secondsUntilUtcMidnight(o.nowMs)) },
        body: { error: `Today's generation spend ($${out.totalUsd.toFixed(2)} reserved or spent) leaves no room for another run under the $${o.capUsd.toFixed(2)} daily limit. Nothing was started and nothing was spent. Please try again tomorrow.`, spendStarted: false } };
    case "replay_pending":
      return { kind: "refused", status: 409, body: { state: "pending", spendStarted: false, requestId,
        error: "This exact request was already started, and it may still be running or its outcome is unknown. It was not run again, so it cannot be charged twice. Wait a minute, check your saved projects, then choose \"Start a new run\" if you still need a draft." } };
    case "replay_settled":
      return { kind: "refused", status: 409, body: { state: "processed", spendStarted: false, requestId,
        error: "This exact request was already processed. Its result is not stored, so it cannot be replayed. Choose \"Start a new run\" to generate again (a new run is counted separately)." } };
    case "binding_mismatch":
      return { kind: "refused", status: 422, body: { state: "mismatch", spendStarted: false, error: "That request id was already used for something else. Nothing was started and nothing was spent. Start a new run." } };
    case "stale_day":
      return { kind: "refused", status: 409, body: { state: "stale", spendStarted: false, error: "That request began on a previous UTC day, so it cannot be continued. Start a new run." } };
    case "unavailable": {
      const msg = out.reason === "missing_schema"
        ? "Spend protection is not set up yet (launch precondition: the spend-reservation schema has not been applied). This request started nothing."
        : out.reason === "busy"
          ? "The spend ledger is busy right now, so this request started nothing."
          : "The daily spend check could not be completed, so this request started nothing.";
      return { kind: "refused", status: 503, headers: { "Retry-After": "30" }, body: {
        error: `${msg} Your brief is kept. ${out.reason === "missing_schema" ? "This needs the site owner to finish setup before generating." : "Wait a moment and retry the same attempt: it is counted once, and an earlier try of it is never charged twice."}`,
        state: "ledger_unavailable", reason: `spend_ledger_${out.reason}`, spendStarted: false, diagnostics: `spend guard unavailable (${out.reason}); no provider was tried` } };
    }
  }
}
