// Booking availability in the generated site (connectors plan §4.2):
// the booking form's hint element appears only on keyed builds, the
// date change fetches /api/site/availability only when a site key is
// present, and a 409 from the submit shows the taken-slot message
// with the next free times instead of the generic send failure.
// Runs the built app.js in a minimal DOM stub, like
// site-submissions-wiring.test.js.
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

function bookingSpec() {
  const spec = buildSpecFromAnalysis(
    JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "sushi-restaurant.json"), "utf8")),
  );
  const booking = spec.pages[0].sections.find((s) => s.type === "booking");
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
      hasAvailabilityHint: new RegExp(`id="${/id="([^"]+)"/.exec(attrs)?.[1]}-availability"`).test(inner),
    });
  }
  return forms;
}

function successTextFor(html, formId) {
  const m = new RegExp(`<p id="${formId}-success"[^>]*>([\\s\\S]*?)</p>`, "i").exec(html);
  return m ? m[1] : "";
}

// Like site-submissions-wiring's runBuiltApp, plus the date/time
// fields' change listeners and the availability hint element, so the
// availability block in app.js can run exactly as in a browser.
function runBuiltApp(html, appJs, fetchImpl) {
  const forms = parseForms(html);
  const elementsById = {};
  const fakeForms = forms.map((f) => {
    const messageEl = { textContent: "", style: {} };
    const successEl = { hidden: true, textContent: successTextFor(html, f.id) };
    const hintEl = { textContent: "", hidden: true };
    elementsById[`${f.id}-message`] = messageEl;
    elementsById[`${f.id}-success`] = successEl;
    elementsById[`${f.id}-availability`] = hintEl;
    const fieldStubs = f.fields.map((field) => ({
      name: field.name,
      value: "",
      required: field.required,
      _listeners: {},
      classList: { add() {}, remove() {} },
      setAttribute() {},
      getAttribute() { return null; },
      addEventListener(type, fn) { this._listeners[type] = fn; },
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
      querySelector(sel) {
        const name = /name="([^"]+)"/.exec(sel)?.[1];
        return fieldStubs.find((x) => x.name === name) ?? null;
      },
      getAttribute(attr) {
        if (attr === "data-form-type") return f.formType;
        if (attr === "data-site-key") return f.siteKey;
        return null;
      },
      addEventListener(type, fn) { this._listeners[type] = fn; },
      reset() { this._resetCalled = true; },
    };
    return { parsed: f, form, messageEl, successEl, hintEl, fieldStubs };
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
    querySelectorAll(sel) {
      if (sel === "form") return fakeForms.map((x) => x.form);
      if (sel === 'form[data-form-type="booking"]') {
        return fakeForms.filter((x) => x.parsed.formType === "booking").map((x) => x.form);
      }
      return [];
    },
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
  await new Promise((r) => setTimeout(r, 10));
}

async function changeField(field, value) {
  field.value = value;
  await field._listeners.change?.();
  await new Promise((r) => setTimeout(r, 10));
}

test("site-calendar: keyed booking build renders the availability hint; key-less does not", async () => {
  const spec = bookingSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const forms = parseForms(files["index.html"]);
  const booking = forms.find((f) => f.formType === "booking");
  assert.ok(booking, "booking form present");
  assert.equal(booking.hasAvailabilityHint, true, "hint element under the time field on a keyed build");
  assert.deepEqual(auditBuiltFiles(files), [], "dead-link audit green");

  const { files: keyless } = await buildSite(bookingSpec(), bookingSpec().images, {});
  const keylessForms = parseForms(keyless["index.html"]);
  const keylessBooking = keylessForms.find((f) => f.formType === "booking");
  assert.ok(keylessBooking, "booking form present without a key");
  assert.equal(keylessBooking.hasAvailabilityHint, false, "no hint element without a key");
  assert.ok(!keyless["index.html"].includes("-availability"), "no availability id anywhere in a key-less build");
});

test("site-calendar: picking a date fetches availability and shows busy times plus next free slots", async () => {
  const spec = bookingSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const harness = runBuiltApp(files["index.html"], files["js/app.js"], async (url) => {
    if (String(url).includes("/api/site/availability")) {
      return {
        status: 200,
        json: async () => ({
          availabilityChecked: true,
          busy: [{ start: "2027-03-14T10:00:00.000Z", end: "2027-03-14T11:00:00.000Z" }],
        }),
      };
    }
    return { status: 201 };
  });
  const booking = harness.fakeForms.find((f) => f.parsed.formType === "booking");
  assert.ok(booking, "booking form present in the harness");
  const dateField = booking.fieldStubs.find((f) => f.name === "bookingDate");
  const timeField = booking.fieldStubs.find((f) => f.name === "bookingTime");
  assert.ok(dateField._listeners.change, "date change listener attached on a keyed build");

  await changeField(dateField, "2027-03-14");
  assert.equal(harness.fetchCalls.length, 1, "one availability fetch on date change");
  assert.equal(
    harness.fetchCalls[0].url,
    `https://forgeai.foundable.app/api/site/availability?siteKey=${SITE_KEY}&date=2027-03-14`,
    "availability URL carries the site key and the chosen date",
  );
  assert.equal(booking.hintEl.hidden, false, "hint shows once availability answers");
  assert.match(booking.hintEl.textContent, /Busy: 10:00–11:00/, "busy time shown");
  // No time picked yet: no next-free list (it is relative to a time).
  assert.doesNotMatch(booking.hintEl.textContent, /Next free/);

  // Picking a time re-renders the hint with the next free starts after it.
  await changeField(timeField, "10:30");
  assert.equal(harness.fetchCalls.length, 1, "a time change reuses the cached availability, no second fetch");
  assert.match(booking.hintEl.textContent, /Busy: 10:00–11:00/, "busy time still shown");
  assert.match(booking.hintEl.textContent, /Next free: 11:00, 11:30, 12:00/, "next free 60-minute starts after the picked time");
});

test("site-calendar: without a key, picking a date never fetches", async () => {
  const spec = bookingSpec();
  const { files } = await buildSite(spec, spec.images, {});
  const harness = runBuiltApp(files["index.html"], files["js/app.js"], async () => ({ status: 201 }));
  const booking = harness.fakeForms.find((f) => f.parsed.formType === "booking");
  assert.ok(booking, "booking form present in the harness");
  const dateField = booking.fieldStubs.find((f) => f.name === "bookingDate");
  assert.equal(dateField._listeners.change, undefined, "no date change listener without a key");
  await changeField(dateField, "2027-03-14");
  assert.equal(harness.fetchCalls.length, 0, "no network call without a key");
});

test("site-calendar: a 409 on submit shows the taken-slot message with next free times and keeps the data", async () => {
  const spec = bookingSpec();
  const { files } = await buildSite(spec, spec.images, { siteKey: SITE_KEY });
  const harness = runBuiltApp(files["index.html"], files["js/app.js"], async (url) => {
    if (String(url).includes("/api/site/availability")) {
      return { status: 200, json: async () => ({ availabilityChecked: false, busy: [] }) };
    }
    return {
      status: 409,
      json: async () => ({ error: "That time is taken.", nextFreeSlots: ["15:00", "15:30", "16:00"] }),
    };
  });
  const booking = harness.fakeForms.find((f) => f.parsed.formType === "booking");
  await submitFake(booking, {
    bookingDate: "2027-03-14",
    bookingTime: "14:30",
    partySize: "2",
    customerName: "Ada Lovelace",
    customerContact: "ada@example.com",
    website: "",
  });
  assert.equal(harness.fetchCalls.length, 1, "one submission POST");
  assert.equal(booking.successEl.hidden, true, "no success shown on a taken slot");
  assert.match(booking.messageEl.textContent, /That time is taken\./, "server's taken-slot message shown");
  assert.match(booking.messageEl.textContent, /Next free: 15:00, 15:30, 16:00/, "next free slots shown");
  assert.equal(booking.form._resetCalled, false, "form keeps its data for another pick");
  assert.deepEqual(harness.localStorageStub._store, {}, "no offline backup: nothing failed to send");
});
