import { test } from "node:test";
import assert from "node:assert/strict";

import {
  auditBuiltFiles,
  collectContact,
  extractContact,
  isRealHref,
  resolveHeroCtas,
  resolveSuccessMessage,
} from "../src/site/cta-targets.js";

const findTarget = (present) => (type) =>
  present.includes(type) ? { slug: "index", anchor: type, href: `#${type}` } : null;

test("isRealHref rejects dead and dangerous hrefs only", () => {
  for (const bad of ["", "   ", "#", "#!", null, undefined, "javascript:alert(1)"]) {
    assert.equal(isRealHref(bad), false, JSON.stringify(bad));
  }
  for (const good of ["#contact", "booking.html#booking", "/about.html", "https://example.com", "mailto:a@b.co", "tel:+15551234567", "/"]) {
    assert.equal(isRealHref(good), true, good);
  }
});

test("extractContact finds a real email and phone, and nothing when absent", () => {
  const found = extractContact("Call us on +1 (555) 123-4567 or email hello@northside.example any time.");
  assert.equal(found.email, "hello@northside.example");
  assert.equal(found.telHref, "tel:+15551234567");
  assert.equal(extractContact("Open Mon–Fri, no phone listed.").phone, null);
  assert.equal(extractContact("Open Mon–Fri, no phone listed.").email, null);
  // A year or a short number is not a phone number.
  assert.equal(extractContact("Est. 1984, 4.92 rating, 105 reviews.").phone, null);
});

test("collectContact prefers an explicit meta.contact, then falls back to site copy", () => {
  const spec = {
    meta: { description: "Ride shop.", contact: { phone: "555-010-2030", email: "shop@example.com" } },
    brief: { offer: "Repairs. Call 999-999-9999." },
    pages: [{ slug: "index", sections: [{ type: "hero", content: { body: "Email other@example.com" } }] }],
  };
  assert.deepEqual(collectContact(spec), {
    phone: "555-010-2030",
    email: "shop@example.com",
    telHref: "tel:5550102030",
  });
  const scanned = collectContact({
    meta: { description: "" },
    brief: { offer: "Ride shop. Reach us at hello@bikes.example or 555 867 5309." },
    pages: [],
  });
  assert.equal(scanned.email, "hello@bikes.example");
  assert.equal(scanned.telHref, "tel:5558675309");
});

test("resolveHeroCtas wires Book a ride to the booking form, contact second", () => {
  const { primary, secondary } = resolveHeroCtas({
    primaryAction: "book",
    contact: { phone: null, email: null, telHref: null },
    findTarget: findTarget(["booking", "contact"]),
    labels: { primary: "Book a ride" },
  });
  assert.deepEqual(primary, { label: "Book a ride", href: "#booking", focusForm: true });
  assert.deepEqual(secondary, { label: "Get in touch", href: "#contact", focusForm: false });
});

test("resolveHeroCtas never invents tel: or mailto: without supplied contact", () => {
  const { primary, secondary } = resolveHeroCtas({
    primaryAction: "contact",
    contact: { phone: null, email: null, telHref: null },
    findTarget: findTarget(["contact"]),
  });
  assert.deepEqual(primary, { label: "Get in touch", href: "#contact", focusForm: false });
  assert.equal(secondary, null);
});

test("resolveHeroCtas uses tel: and mailto: only when the business supplied them", () => {
  const { primary, secondary } = resolveHeroCtas({
    primaryAction: "contact",
    contact: { phone: "555 867 5309", email: "hello@bikes.example", telHref: "tel:5558675309" },
    findTarget: findTarget(["contact"]),
  });
  assert.deepEqual(primary, { label: "Get in touch", href: "#contact", focusForm: false });
  assert.deepEqual(secondary, { label: "Call us", href: "tel:5558675309" });
});

test("resolveHeroCtas drops a primary with no real destination instead of faking one", () => {
  const { primary, secondary } = resolveHeroCtas({
    primaryAction: "view_work",
    contact: { phone: null, email: null, telHref: null },
    findTarget: findTarget([]),
  });
  assert.equal(primary, null);
  assert.equal(secondary, null);
});

test("resolveHeroCtas links to another page when the target section lives there", () => {
  const { primary } = resolveHeroCtas({
    primaryAction: "book",
    contact: { phone: null, email: null, telHref: null },
    findTarget: (type) =>
      type === "booking" ? { slug: "booking", anchor: "booking", href: "booking.html#booking" } : null,
  });
  assert.equal(primary.href, "booking.html#booking");
});

test("resolveSuccessMessage is honest without an endpoint, uses the form copy with one", () => {
  assert.equal(
    resolveSuccessMessage({ successMessage: "Booking received!" }, "booking", false),
    "Saved on this device — the business hasn't received this request yet.",
  );
  assert.equal(
    resolveSuccessMessage({ successMessage: "Thanks! Your message has been sent." }, "contact", false),
    "Saved on this device — your message hasn't been sent anywhere yet.",
  );
  assert.equal(resolveSuccessMessage({ successMessage: "Got it!" }, "contact", true), "Got it!");
});

test("auditBuiltFiles passes clean output and catches every dead control", () => {
  const clean = {
    "index.html": `<!doctype html><html><body><main id="main"><section id="booking"><form id="booking-form"><button type="submit">Book</button><p id="booking-form-message"></p></form><p id="booking-form-success" hidden>Saved on this device — the business hasn't received this request yet.</p></section><a href="#booking">Book</a><a href="about.html#contact">Contact</a><button type="button" class="faq-question">Q</button></main></body></html>`,
    "about.html": `<!doctype html><html><body><main id="main"><section id="contact"></section></main></body></html>`,
  };
  assert.deepEqual(auditBuiltFiles(clean), []);

  const dead = {
    "index.html": `<!doctype html><html><body><main id="main">
      <a href="#">dead</a><a href="">empty</a><a href="#missing">nowhere</a>
      <a href="gone.html">gone page</a><a href="about.html#nope">gone anchor</a>
      <button type="button" class="mystery">???</button>
      <form id="lonely-form"><button type="submit">Send</button></form>
      <form id="liar-form"><button type="submit">Send</button><p id="liar-form-success" hidden>Thanks! Your message has been sent.</p></form>
    </main></body></html>`,
    "about.html": `<!doctype html><html><body><main id="main"></main></body></html>`,
  };
  const issues = auditBuiltFiles(dead);
  assert.ok(issues.some((i) => i.includes('dead href "#"')), issues.join("\n"));
  assert.ok(issues.some((i) => i.includes('dead href ""')), issues.join("\n"));
  assert.ok(issues.some((i) => i.includes("#missing")), issues.join("\n"));
  assert.ok(issues.some((i) => i.includes("gone.html")), issues.join("\n"));
  assert.ok(issues.some((i) => i.includes("about.html#nope")), issues.join("\n"));
  assert.ok(issues.some((i) => i.includes("button with no handler")), issues.join("\n"));
  assert.ok(issues.some((i) => i.includes("lonely-form") && i.includes("no success message")), issues.join("\n"));
  assert.ok(issues.some((i) => i.includes("liar-form") && i.includes("claims a delivery")), issues.join("\n"));
});
