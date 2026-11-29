// Pure validation + pricing helpers for per-site customer accounts and
// Stripe payments (design doc §2C). No I/O, no Supabase, no Stripe —
// the server handlers in ./site-customer.server.ts own the I/O and the
// template never imports this. See ~/workspace/forge-ai-fullstack.md §2C.
import { isValidEmailAddress, stripTags } from "./site-submissions";

/** Minimum customer password length (Supabase Auth also enforces its own floor). */
export const MIN_CUSTOMER_PASSWORD_LENGTH = 8;

/** A checkout amount must be at least $0.50 (Stripe's minimum for most
 *  currencies) and at most $100,000 — a sanity cap against typos, not a
 *  business rule. */
export const MIN_CHECKOUT_AMOUNT_CENTS = 50;
export const MAX_CHECKOUT_AMOUNT_CENTS = 10_000_000;

export interface AuthInput {
  siteKey: string;
  email: string;
  password: string;
}

export type AuthValidationResult =
  | { ok: true; value: AuthInput }
  | { ok: false; field: string; error: string };

function fail(field: string, error: string): AuthValidationResult {
  return { ok: false, field, error };
}

/** Validate a signup/login body server-side: email format, password ≥ 8
 *  chars. Passwords are never logged, stored, or echoed back. */
export function validateAuthInput(input: unknown): AuthValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return fail("body", "That request could not be read.");
  }
  const body = input as Record<string, unknown>;
  const siteKey = typeof body.siteKey === "string" ? stripTags(body.siteKey) : "";
  if (!siteKey) return fail("siteKey", "Add the site this account belongs to.");
  const email = typeof body.email === "string" ? stripTags(body.email) : "";
  if (!email || !isValidEmailAddress(email)) {
    return fail("email", "Add a valid email address.");
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < MIN_CUSTOMER_PASSWORD_LENGTH) {
    return fail("password", `Choose a password of at least ${MIN_CUSTOMER_PASSWORD_LENGTH} characters.`);
  }
  return { ok: true, value: { siteKey, email, password } };
}

// ── Site pricing (validated server-side, never trusted from the client) ──

/** A priced thing the site sells: an item from the saved plan whose price
 *  string parses to a one-time amount in cents. */
export interface PricedItem {
  name: string;
  amountCents: number;
}

/**
 * Parse a plan price string to cents, one-time purchases only.
 * Accepts "$19", "$19.99", "19.99", "$1,299.00". Returns null for
 * anything that is not a single one-time amount: "Free", a range
 * ("$10–$20"), and — deliberately — any recurring price ("/mo",
 * "per month", "/yr", "monthly", "annual", "subscription"): charging a
 * monthly price as a one-time Checkout payment would be the wrong sale,
 * so those items fall back to the contact route instead of a checkout
 * button. Never invents a price.
 */
export function parsePriceToCents(price: string | null | undefined): number | null {
  if (typeof price !== "string") return null;
  const raw = price.trim();
  if (!raw) return null;
  if (/\/\s*(mo|month|yr|year)\b|per\s+(month|year)|monthly|annual|subscription/i.test(raw)) {
    return null;
  }
  const cleaned = raw.replace(/[$€£¥\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number.parseFloat(cleaned) * 100);
  if (!Number.isFinite(cents) || cents < MIN_CHECKOUT_AMOUNT_CENTS) return null;
  if (cents > MAX_CHECKOUT_AMOUNT_CENTS) return null;
  return cents;
}

/** Every priced item in a saved plan (services/menu items carry the
 *  price strings; the plan has no pricing section type). Deduped by
 *  name + amount, in plan order. */
export function extractPricedItems(plan: unknown): PricedItem[] {
  const seen = new Set<string>();
  const out: PricedItem[] = [];
  const visit = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const name = typeof row.title === "string" ? row.title.trim() : "";
      const amountCents = parsePriceToCents(typeof row.price === "string" ? row.price : null);
      if (!name || amountCents === null) continue;
      const key = `${name.toLowerCase()}|${amountCents}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, amountCents });
    }
  };
  if (plan && typeof plan === "object") {
    const p = plan as Record<string, unknown>;
    if (Array.isArray(p.sections)) {
      for (const s of p.sections) visit((s as Record<string, unknown>)?.items);
    }
    if (Array.isArray(p.pages)) {
      for (const page of p.pages) {
        const sections = (page as Record<string, unknown>)?.sections;
        if (Array.isArray(sections)) {
          for (const s of sections) visit((s as Record<string, unknown>)?.items);
        }
      }
    }
  }
  return out;
}

/** The priced item a checkout request names, matched by name
 *  (case-insensitive) AND amount — a client-supplied arbitrary amount
 *  never becomes a charge. Null when nothing on the site sells at
 *  that price under that name. */
export function findPricedItem(
  plan: unknown,
  planName: string,
  amountCents: number,
): PricedItem | null {
  const wanted = planName.trim().toLowerCase();
  if (!wanted) return null;
  return (
    extractPricedItems(plan).find(
      (item) => item.name.toLowerCase() === wanted && item.amountCents === amountCents,
    ) ?? null
  );
}

// ── Checkout request ────────────────────────────────────────────────────

export interface CheckoutInput {
  siteKey: string;
  planName: string;
  amountCents: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
}

export type CheckoutValidationResult =
  | { ok: true; value: CheckoutInput }
  | { ok: false; field: string; error: string };

function checkoutFail(field: string, error: string): CheckoutValidationResult {
  return { ok: false, field, error };
}

/** Validate a checkout body: the plan name and amount are carried by the
 *  request (the template reads them off the priced item) but are only
 *  trusted after findPricedItem checks them against the saved plan. */
export function validateCheckoutInput(input: unknown): CheckoutValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return checkoutFail("body", "That request could not be read.");
  }
  const body = input as Record<string, unknown>;
  const siteKey = typeof body.siteKey === "string" ? stripTags(body.siteKey) : "";
  if (!siteKey) return checkoutFail("siteKey", "Add the site this purchase belongs to.");
  const planName = typeof body.planName === "string" ? stripTags(body.planName) : "";
  if (!planName) return checkoutFail("planName", "Choose what to buy.");
  const amountCents = body.amountCents;
  if (
    typeof amountCents !== "number" ||
    !Number.isInteger(amountCents) ||
    amountCents < MIN_CHECKOUT_AMOUNT_CENTS ||
    amountCents > MAX_CHECKOUT_AMOUNT_CENTS
  ) {
    return checkoutFail("amountCents", "That amount cannot be charged.");
  }
  const currency =
    typeof body.currency === "string" && body.currency.trim()
      ? body.currency.trim().toLowerCase()
      : "usd";
  if (!/^[a-z]{3}$/.test(currency)) {
    return checkoutFail("currency", "Choose a valid currency.");
  }
  const successUrl = typeof body.successUrl === "string" ? body.successUrl.trim() : "";
  if (!successUrl) return checkoutFail("successUrl", "Add a page to return to after payment.");
  const cancelUrl = typeof body.cancelUrl === "string" ? body.cancelUrl.trim() : "";
  if (!cancelUrl) return checkoutFail("cancelUrl", "Add a page to return to if payment is cancelled.");
  return { ok: true, value: { siteKey, planName, amountCents, currency, successUrl, cancelUrl } };
}

/**
 * A Stripe Checkout return URL is only accepted when it is https (http
 * only for localhost previews) and — when the project has a live URL
 * recorded — when its origin matches that live site's origin. A
 * customer must not be able to redirect a payer to an arbitrary site
 * after payment; a site that has never deployed has no recorded origin
 * to check against, so any https URL is accepted there.
 */
export function isAllowedReturnUrl(raw: string, liveUrl: string | null): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const isLocalhost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol === "http:" && !isLocalhost) return false;
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (liveUrl) {
    try {
      if (new URL(liveUrl).origin !== url.origin) return false;
    } catch {
      return false;
    }
  }
  return true;
}
