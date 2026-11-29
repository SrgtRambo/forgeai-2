import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import vm from "node:vm";

import { buildSite, DEFAULT_SUBMIT_URL } from "../src/site/build.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { auditBuiltFiles } from "../src/site/cta-targets.js";

const FIXTURE_DIR = path.join(process.cwd(), "test", "fixtures");
const SITE_KEY = "11111111-2222-3333-4444-555555555555";

function loadSpec(file) {
  const analysis = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, file), "utf8"));
  return buildSpecFromAnalysis(analysis);
}

// Contact form with the fields the submissions API needs, and the
// delivered success message a real generation carries (the mock
// fixture's honest local-only copy is the no-key text, not this).
function contactSpec() {
  const spec = loadSpec("plumber.json");
  const contact = spec.pages[0].sections.find((s) => s.type === "contact");
  contact.content.form.fields = [
    { name: "name", label: "Your name", type: "text", required: true },
    { name: "email", label: "Email", type: "email", required: true },
    { name: "phone", label: "Phone", type: "tel", required: false },
    { name: "message", label: "Message", type: "textarea", required: true },
  ];
  contact.content.form.successMessage = "Thanks! Your message has been sent.";
  return spec;
}

function bookingSpec() {
  const spec = loadSpec("sushi-restaurant.json");
  const booking = spec.pages[0].sections.find((s) => s.type === "booking");
  // Exercise the delivered default (no custom success message).
  booking.content.form.successMessage = "";
  return spec;
}

function parseForms(html) {
  const forms = [];
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const attrs = m[1];
    const inner = m[2];
    const fields = [];
    for (const f of inner.matchAll(/<(?:input|select|textarea)\b[^>]*>/gi)) {
      const tag = f[0];
      const name = /name="([^"]+)"/.exec(tag)?.[1];
      if (!name) continue;
      fields.push({ name, required: /\brequired\b/.test(tag) });
    }
    forms.push({
      id: /id="([^"]+)"/.exec(attrs)?.[1],
      formType: /data-form-type="([^"]*)"/.exec(attrs)?.[1] || null,
      siteKey: /data-site-key="([^"]*)"/.exec(attrs)?.[1] || null,
      fields,
      honeypot: /<input\b[^>]*name="website"[^>]*>/.test(inner),
      honeypotLabelled: /Leave this field blank/.test(inner),
    });
  }
  return forms;
}

function successTextFor(html, formId) {
  const m = new RegExp(`<p id="${formId}-success"[^>]*>([\\s\\S]*?)</p>`, "i").exec(html);
  return m ? m[1] : "";
}

// Run the built app.js in a minimal DOM stub, with the built page's own
// window.FORGE_SITE snippet executed first, exactly as a browser runs
// the inline config script before the deferred app.js.
function runBuiltApp(html, appJs, fetchImpl) {
  const forms = parseForms(html);
  const elementsById = {};
  const fakeForms = forms.map((f) => {
    const messageEl = { textContent: "", style: {} };
    const successEl = { hidden: true, textContent: successTextFor(html, f.id) };
    elementsById[`${f.id}-message`] = messageEl;
    elementsById[`${f.id}-success`] = successEl;
    const fieldStubs = f.fields.map((field) => ({
      name: field.name,
      value: "",
      required: field.required,
      classList: { add() {}, remove() {} },
      setAttribute() {},
      getAttribute() { return null; },
      offsetWidth: 0,
    }));
    const form = {
      id: f.id,
      _listeners: {},
      _resetCalled: false,
      _fields: fieldStubs,
      querySelectorAll(sel) {
        if (sel === "[required]") return fieldStubs.filter((x) => x.required);
        if (sel === "input, select, textarea") return fieldStubs;
        return [];
      },
      getAttribute(attr) {
        if (attr === "data-form-type") return f.formType;
        if (attr === "data-site-key") return f.siteKey;
        return null;
      },
      addEventListener(type, fn) { this._listeners[type] = fn; },
      reset() { this._resetCalled = true; },
    };
    return { parsed: f, form, messageEl, successEl, fieldStubs };
  });

  const localStorageStub = {
    _store: {},
    setItem(k, v) { this._store[k] = String(v); },
    getItem(k) { return this._store[k] ?? null; },
  };
  const fetchCalls = [];
  const fetchStub = async (url, options) => {
    fetchCalls.push({ url, options });
    return fetchImpl(url, options);
  };
  const documentStub = {
    documentElement: { classList: { add() {} }, style: { setProperty() {} } },
    querySelectorAll(sel) { return sel === "form" ? fakeForms.map((x) => x.form) : []; },
    querySelector() { return null; },
    getElementById(id) { return elementsById[id] || null; },
    createElement() { return { classList: { add() {}, remove() {} }, setAttribute() {}, style: {} }; },
    body: { appendChild() {} },
  };
  const sandbox = {
    window: null,
    document: documentStub,
    localStorage: localStorageStub,
    fetch: fetchStub,
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => 0,
    console,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const forgeScript = /<script>(window\.FORGE_SITE = \{[^<]*\});<\/script>/.exec(html)?.[1];
  if (forgeScript) vm.runInContext(forgeScript, sandbox);
  vm.runInContext(appJs, sandbox);
  return { fakeForms, localStorageStub, fetchCalls };
}

async function submitFake(fake, values) {
  for (const field of fake.fieldStubs) {
    if (Object.prototype.hasOwnProperty.call(values, field.name)) field.value = values[field.name];
  }
  await fake.form._listeners.submit({ preventDefault() {} });
  // Let the fetch promise chain settle.
  await new Promise((r) => setTimeout(r, 10));
}

test("site-submissions: keyed build emits FORGE_SITE, typed forms and honeypot", async () => {
  const spec = contactSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const html = files["index.html"];
  assert.ok(
    html.includes(
      `window.FORGE_SITE = {"siteKey":"${SITE_KEY}","submitUrl":"${DEFAULT_SUBMIT_URL}","paymentsConfigured":false,"checkoutUrl":"https://forgeai.foundable.app/api/site/checkout"}`,
    ),
    "FORGE_SITE emitted with the key, the default submit URL, and the payments wiring",
  );
  const forms = parseForms(html);
  assert.equal(forms.length, 3, "one submission form + signup + login on the page");
  assert.equal(forms.filter((f) => f.formType === "contact").length, 1);
  assert.equal(forms.filter((f) => f.formType === "account").length, 2, "account forms ship with a key");
  assert.equal(forms[0].formType, "contact");
  assert.equal(forms[0].siteKey, SITE_KEY);
  assert.equal(forms[0].honeypot, true, "honeypot field present");
  assert.equal(forms[0].honeypotLabelled, true, "honeypot is labelled, not a trap");
  assert.deepEqual(
    forms[0].fields.map((f) => f.name),
    ["name", "email", "phone", "message", "website"],
    "honeypot is a field of the form",
  );
  assert.ok(files["css/site.css"].includes(".hp-field"), "honeypot CSS shipped");
  assert.deepEqual(auditBuiltFiles(files), [], "dead-link audit green");
});

test("site-submissions: keyed booking build types both forms", async () => {
  const spec = bookingSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const html = files["index.html"];
  const forms = parseForms(html);
  assert.equal(forms.length, 4, "contact + booking forms + signup + login");
  const byType = Object.fromEntries(
    forms.filter((f) => f.formType !== "account").map((f) => [f.formType, f]),
  );
  assert.deepEqual(
    forms.filter((f) => f.formType === "account").map((f) => f.id),
    ["forge-signup-form", "forge-login-form"],
  );
  assert.equal(byType.contact.siteKey, SITE_KEY);
  assert.equal(byType.booking.siteKey, SITE_KEY);
  assert.equal(byType.contact.honeypot, true);
  assert.equal(byType.booking.honeypot, true);
  assert.equal(
    successTextFor(html, byType.booking.id),
    "Thanks! Your booking request has been received.",
    "keyed booking form uses the delivered success copy",
  );
  assert.deepEqual(auditBuiltFiles(files), [], "dead-link audit green");
});

test("site-submissions: options.siteKey wins, meta.siteKey honoured, custom submitUrl used", async () => {
  const spec = contactSpec();
  spec.meta.siteKey = "meta-key-0000-0000-0000-000000000000";
  const { files: optionsWin } = await buildSite(spec, spec.images, { siteKey: "options-key-0000-0000-0000-000000000000" });
  assert.ok(optionsWin["index.html"].includes('"siteKey":"options-key-0000-0000-0000-000000000000"'), "options key wins");
  const { files: metaOnly } = await buildSite(spec, spec.images, {});
  assert.ok(metaOnly["index.html"].includes('"siteKey":"meta-key-0000-0000-0000-000000000000"'), "meta key honoured");
  assert.ok(metaOnly["index.html"].includes(`"submitUrl":"${DEFAULT_SUBMIT_URL}"`), "default submit URL");
  const { files: custom } = await buildSite(spec, spec.images, { siteKey: SITE_KEY, submitUrl: "https://example.com/submit" });
  assert.ok(custom["index.html"].includes('"submitUrl":"https://example.com/submit"'), "custom submit URL used");
  assert.deepEqual(auditBuiltFiles(metaOnly), [], "dead-link audit green for meta-key build");
});

test("site-submissions: without a key the build stays local-only with honest copy", async () => {
  const spec = contactSpec();
  const { files } = await buildSite(spec, spec.images, {});
  const html = files["index.html"];
  assert.ok(!html.includes("window.FORGE_SITE"), "no FORGE_SITE without a key");
  const forms = parseForms(html);
  assert.equal(forms.length, 1);
  assert.equal(forms[0].siteKey, null, "no data-site-key without a key");
  assert.equal(forms[0].formType, "contact", "forms are still typed");
  assert.equal(forms[0].honeypot, true, "honeypot still present");
  assert.ok(/Saved on this device/.test(html), "honest saved-on-device copy is present");
  assert.ok(!/has been sent|has been received/i.test(html), "no fake sent/received copy");
  assert.deepEqual(auditBuiltFiles(files), [], "dead-link audit green for key-less builds");
});

test("site-submissions: audit fails a form with a siteKey but no submit URL", async () => {
  const spec = contactSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const stripped = {
    ...files,
    "index.html": files["index.html"].replace(/<script>window\.FORGE_SITE = \{[^<]*\};<\/script>\n?/, ""),
  };
  assert.ok(!stripped["index.html"].includes("window.FORGE_SITE"), "fixture really removed the config");
  const issues = auditBuiltFiles(stripped);
  assert.ok(
    issues.some((i) => i.includes("has a siteKey but no submit URL")),
    issues.join("; "),
  );
});

test("site-submissions: audit fails a submit URL with a form that has no data-form-type", async () => {
  const spec = contactSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const stripped = {
    ...files,
    "index.html": files["index.html"].replace(/ data-form-type="contact"/, ""),
  };
  const issues = auditBuiltFiles(stripped);
  assert.ok(
    issues.some((i) => i.includes("has a submit URL but no data-form-type")),
    issues.join("; "),
  );
});

test("site-submissions: contact form submits the exact API payload on 201", async () => {
  const spec = contactSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const harness = runBuiltApp(files["index.html"], files["js/app.js"], async () => ({ status: 201 }));
  const fake = harness.fakeForms[0];
  await submitFake(fake, {
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "555-010-2030",
    message: "Hello, I need a quote.",
    website: "",
  });
  assert.equal(harness.fetchCalls.length, 1, "one submission POST");
  const call = harness.fetchCalls[0];
  assert.equal(call.url, DEFAULT_SUBMIT_URL);
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(call.options.body), {
    siteKey: SITE_KEY,
    type: "contact",
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "555-010-2030",
    message: "Hello, I need a quote.",
    website: "",
  });
  assert.equal(fake.successEl.hidden, false, "success shows on 201");
  assert.equal(fake.successEl.textContent, "Thanks! Your message has been sent.");
  assert.equal(fake.messageEl.textContent, "");
  assert.equal(fake.form._resetCalled, true, "form resets after delivery");
  assert.deepEqual(harness.localStorageStub._store, {}, "no local backup on a delivered send");
});

test("site-submissions: a keyed 201 shows delivered copy even when the spec carries the honest local-only text", async () => {
  // buildSpecFromAnalysis hardcodes the local-only copy as form.successMessage;
  // the runtime must not show it after a real delivery.
  const spec = contactSpec();
  const contact = spec.pages[0].sections.find((s) => s.type === "contact");
  contact.content.form.successMessage = "Saved on this device — your message hasn't been sent anywhere yet.";
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const harness = runBuiltApp(files["index.html"], files["js/app.js"], async () => ({ status: 201 }));
  const fake = harness.fakeForms[0];
  await submitFake(fake, {
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "555-010-2030",
    message: "Hello, I need a quote.",
    website: "",
  });
  assert.equal(fake.successEl.hidden, false, "success shows on 201");
  assert.equal(fake.successEl.textContent, "Thanks! Your message has been sent.");
  assert.doesNotMatch(fake.successEl.textContent, /Saved on this device/);
});

test("site-submissions: booking form maps its fields onto the API payload on 201", async () => {
  const spec = bookingSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const harness = runBuiltApp(files["index.html"], files["js/app.js"], async () => ({ status: 201 }));
  const booking = harness.fakeForms.find((f) => f.parsed.formType === "booking");
  assert.ok(booking, "booking form present in the harness");
  await submitFake(booking, {
    bookingDate: "2027-03-14",
    bookingTime: "19:00",
    partySize: "2",
    customerName: "Ada Lovelace",
    customerContact: "ada@example.com",
    website: "",
  });
  assert.equal(harness.fetchCalls.length, 1, "one submission POST");
  assert.deepEqual(JSON.parse(harness.fetchCalls[0].options.body), {
    siteKey: SITE_KEY,
    type: "booking",
    name: "Ada Lovelace",
    email: "ada@example.com",
    message: "Party size: 2",
    bookingDate: "2027-03-14",
    bookingTime: "19:00",
    website: "",
  });
  assert.equal(booking.successEl.hidden, false, "success shows on 201");
  assert.equal(booking.successEl.textContent, "Thanks! Your booking request has been received.");
  assert.equal(booking.form._resetCalled, true, "form resets after delivery");
});

test("site-submissions: non-201 and network failure keep the data and save an offline backup", async () => {
  for (const [label, fetchImpl] of [
    ["400 validation failure", async () => ({ status: 400 })],
    ["200 non-201", async () => ({ status: 200 })],
    ["network error", async () => { throw new Error("down"); }],
  ]) {
    const spec = contactSpec();
    const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
    const harness = runBuiltApp(files["index.html"], files["js/app.js"], fetchImpl);
    const fake = harness.fakeForms[0];
    await submitFake(fake, {
      name: "Ada Lovelace",
      email: "ada@example.com",
      message: "Hello.",
      website: "",
    });
    assert.equal(harness.fetchCalls.length, 1, `${label}: the send was attempted`);
    assert.equal(fake.successEl.hidden, true, `${label}: no success shown`);
    assert.match(fake.messageEl.textContent, /could not send/, `${label}: error shown`);
    assert.match(fake.messageEl.textContent, /saved on this device/i, `${label}: offline backup noted in copy`);
    assert.equal(fake.form._resetCalled, false, `${label}: form keeps its data`);
    const backup = JSON.parse(harness.localStorageStub.getItem(fake.form.id));
    assert.equal(backup.name, "Ada Lovelace", `${label}: offline backup saved`);
    assert.equal(backup.message, "Hello.", `${label}: backup holds the message`);
  }
});

test("site-submissions: without a key the form saves locally and never fetches", async () => {
  const spec = contactSpec();
  const { files } = await buildSite(spec, spec.images, {});
  const harness = runBuiltApp(files["index.html"], files["js/app.js"], async () => ({ status: 201 }));
  const fake = harness.fakeForms[0];
  await submitFake(fake, {
    name: "Ada Lovelace",
    email: "ada@example.com",
    message: "Hello.",
    website: "",
  });
  assert.equal(harness.fetchCalls.length, 0, "no network call without a key");
  assert.equal(fake.successEl.hidden, false, "local success shows");
  assert.match(fake.successEl.textContent, /Saved on this device/);
  assert.equal(fake.form._resetCalled, true, "form resets after local save");
  const backup = JSON.parse(harness.localStorageStub.getItem(fake.form.id));
  assert.equal(backup.name, "Ada Lovelace");
});
