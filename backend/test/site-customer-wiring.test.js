// Tests for per-site customer accounts + Stripe payments in the
// generated-site template (design doc §2C): the account section, the
// Checkout buttons / honest not-configured note, window.FORGE_SITE, the
// dead-link audit, and the built app.js actually calling the auth +
// checkout routes. No live Stripe, no real network.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import vm from "node:vm";

import { buildSite, DEFAULT_CHECKOUT_URL, DEFAULT_SUBMIT_URL } from "../src/site/build.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { auditBuiltFiles, extractForgeSite } from "../src/site/cta-targets.js";
import { variants as pricingVariants } from "../src/site/sections/pricing.js";

const SITE_KEY = "11111111-2222-3333-4444-555555555555";

const CTX = {
  content: {},
  images: {},
  imageCredits: [],
  palette: {},
  fonts: {},
  density: "regular",
  radius: "soft",
  motion: "subtle",
  imageStyle: "natural",
};

const PLANS = {
  heading: "Pricing",
  plans: [
    { name: "Tune-up", price: "$49", description: "Full service", features: ["Clean", "Lube"], buttonLabel: "Buy now" },
    { name: "Monthly club", price: "$19/mo", description: "Monthly", features: ["Rides"], buttonLabel: "Subscribe" },
  ],
};

function pricingSpec() {
  const spec = buildSpecFromAnalysis(
    JSON.parse(fs.readFileSync("test/fixtures/b2b-saas.json", "utf8")),
  );
  spec.pages[0].sections.splice(2, 0, { type: "pricing", variant: "three-tier", content: PLANS });
  return spec;
}

async function buildWithPayments(paymentsConfigured) {
  const { files } = await buildSite(pricingSpec(), [], {
    siteKey: SITE_KEY,
    ...(paymentsConfigured ? { paymentsConfigured: true } : {}),
  });
  return files;
}

function indexHtml(files) {
  return String(files["index.html"]);
}

// ── Pricing buttons ─────────────────────────────────────────────────────

test("pricing with payments configured renders a real Checkout button for a one-time price", () => {
  const html = pricingVariants["three-tier"].render({
    ...CTX,
    paymentsConfigured: true,
    content: PLANS,
  });
  assert.match(html, /data-forge-checkout/);
  assert.match(html, /data-plan-name="Tune-up"/);
  assert.match(html, /data-amount-cents="4900"/);
  // The monthly price is recurring: never a one-time checkout button.
  // It falls back to the page's contact link instead.
  assert.doesNotMatch(html, /data-plan-name="Monthly club"/);
  const withNav = pricingVariants["three-tier"].render({
    ...CTX,
    paymentsConfigured: true,
    navCta: { href: "#contact" },
    content: PLANS,
  });
  assert.match(withNav, /<a href="#contact" class="btn">Subscribe<\/a>/);
});

test("pricing without payments configured shows the honest note, never a fake checkout button", () => {
  const html = pricingVariants["three-tier"].render({
    ...CTX,
    paymentsConfigured: false,
    siteKey: SITE_KEY,
    content: PLANS,
  });
  assert.doesNotMatch(html, /data-forge-checkout/);
  assert.match(html, /Payments aren't set up yet/);
  // A non-purchase label keeps its legacy link.
  const linked = pricingVariants["three-tier"].render({
    ...CTX,
    paymentsConfigured: false,
    navCta: { href: "#contact" },
    content: {
      heading: "Pricing",
      plans: [{ name: "Tune-up", price: "$49", description: "Full service", features: [], buttonLabel: "Learn more" }],
    },
  });
  assert.match(linked, /<a href="#contact" class="btn">Learn more<\/a>/);
});

test("pricing rendered without a build keeps its legacy link behaviour", () => {
  const html = pricingVariants["three-tier"].render({
    ...CTX,
    navCta: { href: "#contact" },
    content: PLANS,
  });
  assert.doesNotMatch(html, /data-forge-checkout/);
  assert.doesNotMatch(html, /Payments aren't set up yet/);
  assert.match(html, /<a href="#contact" class="btn">Buy now<\/a>/);
});

// ── Built site ──────────────────────────────────────────────────────────

test("built site with payments configured wires FORGE_SITE, account UI, and checkout buttons; audit green", async () => {
  const files = await buildWithPayments(true);
  const html = indexHtml(files);
  const forge = extractForgeSite(html);
  assert.equal(forge.siteKey, SITE_KEY);
  assert.equal(forge.submitUrl, DEFAULT_SUBMIT_URL);
  assert.match(html, /"paymentsConfigured":true/);
  assert.match(html, new RegExp(`"checkoutUrl":"${DEFAULT_CHECKOUT_URL.replace(/\//g, "\\/")}"`));
  // Account UI: signup + login forms, typed as account, with success elements.
  assert.match(html, /<form id="forge-signup-form" data-form-type="account">/);
  assert.match(html, /<form id="forge-login-form" data-form-type="account">/);
  assert.match(html, /id="forge-signup-form-success"/);
  assert.match(html, /id="forge-login-form-success"/);
  assert.match(html, /My bookings/);
  assert.match(html, /data-forge-signout/);
  // Checkout button for the one-time plan; honest note nowhere (payments on).
  assert.match(html, /data-forge-checkout/);
  assert.match(html, /data-amount-cents="4900"/);
  assert.doesNotMatch(html, /Payments aren't set up yet/);
  assert.deepEqual(auditBuiltFiles(files), []);
});

test("built site without payments configured shows the honest note and no checkout button; audit green", async () => {
  const files = await buildWithPayments(false);
  const html = indexHtml(files);
  assert.match(html, /"paymentsConfigured":false/);
  assert.doesNotMatch(html, /data-forge-checkout/);
  assert.match(html, /Payments aren't set up yet/);
  // The account UI still ships: login/signup do not need Stripe.
  assert.match(html, /forge-signup-form/);
  assert.match(html, /forge-login-form/);
  assert.deepEqual(auditBuiltFiles(files), []);
});

test("built site without a site key has no account section and no checkout wiring; audit green", async () => {
  const { files } = await buildSite(pricingSpec(), [], {});
  const html = indexHtml(files);
  assert.equal(extractForgeSite(html), null);
  assert.doesNotMatch(html, /forge-signup-form/);
  assert.doesNotMatch(html, /data-forge-checkout/);
  assert.doesNotMatch(html, /Payments aren't set up yet/);
  assert.deepEqual(auditBuiltFiles(files), []);
});

// ── Built app.js, run in a vm ───────────────────────────────────────────
// Minimal DOM stub: every lookup the script does is null-guarded in the
// source, so unknown selectors answer null/[] and only the controls
// under test are fakes.

function makeElement(over = {}) {
  const listeners = {};
  return {
    _listeners: listeners,
    hidden: false,
    textContent: "",
    disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    style: {},
    addEventListener(type, fn) { listeners[type] = fn; },
    removeEventListener() {},
    setAttribute() {},
    getAttribute(attr) { return over.attrs?.[attr] ?? null; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    appendChild() {},
    focus() {},
    reset() {},
    parentElement: over.parentElement ?? null,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("built app.js: a checkout click POSTs the priced plan and redirects to the Stripe URL", async () => {
  const files = await buildWithPayments(true);
  const appJs = String(files["js/app.js"]);
  const messageEl = makeElement();
  const button = makeElement({ attrs: { "data-plan-name": "Tune-up", "data-amount-cents": "4900" } });
  button.parentElement = makeElement();
  button.parentElement.querySelector = () => messageEl;
  const calls = [];
  const loc = { origin: "https://northside.example.com", pathname: "/index.html", search: "", href: "" };
  const store = {};
  const doc = {
    documentElement: { classList: { add() {}, remove() {} }, style: { setProperty() {} } },
    querySelectorAll: (sel) => (sel === "[data-forge-checkout]" ? [button] : []),
    querySelector: () => null,
    getElementById: () => null,
    createElement: () => makeElement(),
    addEventListener() {},
  };
  const sb = {
    document: doc,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: loc,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    fetch: async (url, options) => {
      calls.push({ url, options });
      return { status: 200, json: async () => ({ url: "https://checkout.stripe.com/pay/cs_test_1", sessionId: "cs_test_1" }) };
    },
    console,
    URLSearchParams,
    setTimeout,
    clearTimeout,
  };
  sb.window = sb;
  sb.FORGE_SITE = { siteKey: SITE_KEY, submitUrl: DEFAULT_SUBMIT_URL, paymentsConfigured: true, checkoutUrl: DEFAULT_CHECKOUT_URL };
  sb.window.FORGE_SITE = sb.FORGE_SITE;
  vm.createContext(sb);
  vm.runInContext(appJs, sb);
  button._listeners.click();
  await tick();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, DEFAULT_CHECKOUT_URL);
  const sent = JSON.parse(calls[0].options.body);
  assert.equal(sent.siteKey, SITE_KEY);
  assert.equal(sent.planName, "Tune-up");
  assert.equal(sent.amountCents, 4900);
  assert.match(sent.successUrl, /payment=success&session_id=\{CHECKOUT_SESSION_ID\}/);
  assert.equal(loc.href, "https://checkout.stripe.com/pay/cs_test_1");
});

test("built app.js: signup POSTs to the auth route and lands signed in", async () => {
  const files = await buildWithPayments(false);
  const appJs = String(files["js/app.js"]);
  const signupForm = makeElement();
  signupForm.querySelectorAll = (sel) =>
    sel === "input"
      ? [
          { name: "email", value: "ana@example.com" },
          { name: "password", value: "correct-horse" },
        ]
      : [];
  const messageEl = makeElement();
  const successEl = makeElement();
  successEl.hidden = true;
  const calls = [];
  const store = {};
  const byId = {
    "forge-signup-form": signupForm,
    "forge-signup-form-message": messageEl,
    "forge-signup-form-success": successEl,
  };
  const doc = {
    documentElement: { classList: { add() {}, remove() {} }, style: { setProperty() {} } },
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: (id) => byId[id] ?? null,
    createElement: () => makeElement(),
    addEventListener() {},
  };
  const sb = {
    document: doc,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: { origin: "https://northside.example.com", pathname: "/index.html", search: "", href: "" },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/api/site/auth/signup")) {
        return { status: 201, json: async () => ({ id: "cust-1", email: "ana@example.com" }) };
      }
      if (url.endsWith("/api/site/auth/login")) {
        return { status: 200, json: async () => ({ accessToken: "tok-1", user: { id: "cust-1", email: "ana@example.com" } }) };
      }
      if (url.includes("/api/site/auth/my-submissions")) {
        return { status: 200, json: async () => ({ submissions: [] }) };
      }
      return { status: 404, json: async () => ({}) };
    },
    console,
    URLSearchParams,
    setTimeout,
    clearTimeout,
  };
  sb.window = sb;
  sb.FORGE_SITE = { siteKey: SITE_KEY, submitUrl: DEFAULT_SUBMIT_URL, paymentsConfigured: false, checkoutUrl: DEFAULT_CHECKOUT_URL };
  sb.window.FORGE_SITE = sb.FORGE_SITE;
  vm.createContext(sb);
  vm.runInContext(appJs, sb);
  signupForm._listeners.submit({ preventDefault() {} });
  await tick();
  await tick();
  await tick();
  assert.equal(calls.length, 3);
  assert.ok(calls[0].url.endsWith("/api/site/auth/signup"));
  const signupBody = JSON.parse(calls[0].options.body);
  assert.equal(signupBody.siteKey, SITE_KEY);
  assert.equal(signupBody.email, "ana@example.com");
  assert.equal(signupBody.password, "correct-horse");
  assert.ok(calls[1].url.endsWith("/api/site/auth/login"));
  assert.ok(calls[2].url.includes("/api/site/auth/my-submissions"));
  assert.equal(store[`forge_customer_token_${SITE_KEY}`], "tok-1");
  assert.equal(successEl.hidden, false);
});
