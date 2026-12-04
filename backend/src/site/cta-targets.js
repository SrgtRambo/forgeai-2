// CTA targets for generated sites: resolve every button and link to a
// real destination, or don't render it. Nothing here invents contact
// details — a phone number or email is only used when it appears in the
// spec the customer supplied (explicit meta.contact, or the brief and
// section copy). A link that has no real destination is omitted, never
// rendered as href="#".

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
// Phone-like runs: at least 7 digits, with an optional leading + and the
// separators people actually write. A bare 4-digit year or price is too
// short to match; a 7+ digit run in business copy is a phone number.
const PHONE_CANDIDATE_RE = /\+?\d[\d\s().-]{5,}\d/g;

/** True for a link that goes somewhere: non-empty, not "#" and not javascript:. */
export function isRealHref(href) {
  if (typeof href !== "string") return false;
  const h = href.trim();
  if (!h || h === "#" || h.startsWith("#!")) return false;
  if (/^javascript:/i.test(h)) return false;
  return true;
}

/** Pull the first email and phone number out of free text, if any. */
export function extractContact(text) {
  const out = { phone: null, email: null, telHref: null };
  if (typeof text !== "string" || !text) return out;
  const email = text.match(EMAIL_RE);
  if (email) out.email = email[0];
  for (const candidate of text.match(PHONE_CANDIDATE_RE) || []) {
    const plus = candidate.trim().startsWith("+");
    const digits = candidate.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) {
      out.phone = candidate.trim();
      out.telHref = `tel:${plus ? "+" : ""}${digits}`;
      break;
    }
  }
  return out;
}

function collectStrings(value, out) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectStrings(v, out));
}

/**
 * Contact details for a spec, from the most explicit source first:
 * spec.meta.contact ({ phone, email }), then the brief offer, the meta
 * description/tagline, then every section's copy. Returns
 * { phone, email, telHref } with nulls where nothing was supplied.
 */
export function collectContact(spec) {
  const found = { phone: null, email: null, telHref: null };
  const explicit = spec?.meta?.contact;
  if (explicit && typeof explicit === "object") {
    if (typeof explicit.email === "string" && EMAIL_RE.test(explicit.email)) found.email = explicit.email.match(EMAIL_RE)[0];
    if (typeof explicit.phone === "string") {
      const p = extractContact(explicit.phone);
      if (p.phone) { found.phone = p.phone; found.telHref = p.telHref; }
    }
  }
  const texts = [];
  if (spec?.brief?.offer) texts.push(spec.brief.offer);
  if (spec?.meta?.description) texts.push(spec.meta.description);
  if (spec?.meta?.tagline) texts.push(spec.meta.tagline);
  for (const page of spec?.pages || []) {
    for (const section of page?.sections || []) collectStrings(section?.content, texts);
  }
  const scanned = extractContact(texts.join("\n"));
  if (!found.email && scanned.email) found.email = scanned.email;
  if (!found.phone && scanned.phone) { found.phone = scanned.phone; found.telHref = scanned.telHref; }
  return found;
}

/** First page (in spec order) that contains a section of the given type. */
export function findSectionTarget(spec, type, fromSlug) {
  const pages = Array.isArray(spec?.pages) ? spec.pages : [];
  const page = pages.find((p) => (p?.sections || []).some((s) => s && s.type === type));
  if (!page) return null;
  return { slug: page.slug, anchor: type, href: page.slug === fromSlug ? `#${type}` : `${page.slug}.html#${type}` };
}

// Candidate destinations per primary action, in preference order. A
// section candidate only resolves when that section exists somewhere in
// the site; tel:/mailto: only when the business actually supplied one.
const ACTION_CANDIDATES = {
  book: [
    { kind: "section", type: "booking", label: "Book now", focusForm: true },
    { kind: "section", type: "contact", label: "Get in touch" },
    { kind: "tel", label: "Call us" },
    { kind: "mailto", label: "Email us" },
  ],
  contact: [
    { kind: "section", type: "contact", label: "Get in touch" },
    { kind: "tel", label: "Call us" },
    { kind: "mailto", label: "Email us" },
    { kind: "section", type: "booking", label: "Book now", focusForm: true },
  ],
  enquire: [
    { kind: "section", type: "contact", label: "Enquire now" },
    { kind: "tel", label: "Call us" },
    { kind: "mailto", label: "Email us" },
    { kind: "section", type: "booking", label: "Book now", focusForm: true },
  ],
  buy: [
    { kind: "section", type: "contact", label: "Enquire now" },
    { kind: "tel", label: "Call us" },
    { kind: "mailto", label: "Email us" },
  ],
  apply: [
    { kind: "section", type: "contact", label: "Apply now" },
    { kind: "tel", label: "Call us" },
    { kind: "mailto", label: "Email us" },
  ],
  subscribe: [
    { kind: "section", type: "contact", label: "Subscribe" },
    { kind: "tel", label: "Call us" },
    { kind: "mailto", label: "Email us" },
  ],
  view_work: [
    { kind: "section", type: "portfolio", label: "See our work" },
    { kind: "section", type: "gallery", label: "See our work" },
    { kind: "section", type: "contact", label: "Get in touch" },
  ],
  // A shop's primary action is the shop itself: the catalog page
  // (store-grid section) first, then the contact section.
  shop: [
    { kind: "section", type: "store-grid", label: "Shop now" },
    { kind: "section", type: "contact", label: "Get in touch" },
    { kind: "tel", label: "Call us" },
    { kind: "mailto", label: "Email us" },
  ],
  visit: [
    { kind: "section", type: "hours", label: "Visit us" },
    { kind: "section", type: "contact", label: "Get in touch" },
    { kind: "tel", label: "Call us" },
  ],
  learn_more: [
    { kind: "section", type: "about", label: "Learn more" },
    { kind: "section", type: "services", label: "Our services" },
    { kind: "section", type: "contact", label: "Get in touch" },
  ],
};

function resolveCandidate(candidate, contact, findTarget) {
  if (candidate.kind === "section") {
    const target = findTarget(candidate.type);
    if (!target) return null;
    return { label: candidate.label, href: target.href, focusForm: !!candidate.focusForm };
  }
  if (candidate.kind === "tel") {
    if (!contact?.telHref) return null;
    return { label: candidate.label, href: contact.telHref };
  }
  if (candidate.kind === "mailto") {
    if (!contact?.email) return null;
    return { label: candidate.label, href: `mailto:${contact.email}` };
  }
  return null;
}

/**
 * Hero CTAs for a page: { primary, secondary }, each { label, href,
 * focusForm? } or null. Primary is the first candidate that resolves to
 * a real destination; secondary is the next resolvable candidate that
 * points somewhere different. Labels may be overridden (hero copy
 * labels); hrefs are always resolved here, never taken from content.
 * When nothing resolves, the hero renders no buttons at all.
 *
 * One primary action per view (2026-12-03): the hero renders ONE
 * button (the primary). The secondary is returned so the hero can
 * offer it as a plain text link underneath — never a second button
 * next to the first.
 */
export function resolveHeroCtas({ primaryAction, contact, findTarget, labels = {} }) {
  const candidates = ACTION_CANDIDATES[primaryAction] || ACTION_CANDIDATES.contact;
  const resolved = [];
  for (const candidate of candidates) {
    const cta = resolveCandidate(candidate, contact, findTarget);
    if (cta && !resolved.some((r) => r.href === cta.href)) resolved.push(cta);
    if (resolved.length >= 2) break;
  }
  const primary = resolved[0] ? { ...resolved[0], label: labels.primary || resolved[0].label } : null;
  const secondary = resolved[1] ? { ...resolved[1], label: labels.secondary || resolved[1].label } : null;
  return { primary, secondary };
}

// Success copy for a form. Without a delivery endpoint the submission is
// only saved on the visitor's own device, so the message must say exactly
// that — never "sent" or "received". With an endpoint configured, the
// form's own success message is used.
export const HONEST_SUCCESS = {
  booking: "Saved on this device — the business hasn't received this request yet.",
  contact: "Saved on this device — your message hasn't been sent anywhere yet.",
};
const DELIVERED_SUCCESS = {
  booking: "Thanks! Your booking request has been received.",
  contact: "Thanks! Your message has been sent.",
};
export function resolveSuccessMessage(form, kind, hasEndpoint) {
  if (hasEndpoint) return (form?.successMessage || "").trim() || DELIVERED_SUCCESS[kind];
  return HONEST_SUCCESS[kind];
}

// Honeypot field for forms: hidden from sighted users (off-screen via
// .hp-field, out of the tab order) but labelled, so it is never a trap
// for a real visitor who encounters it. Bots fill it; the submissions
// API rejects any submission where it is non-empty.
export function honeypotFieldHtml(id) {
  return `<div class="hp-field" aria-hidden="true"><label for="${id}-website">Leave this field blank</label><input type="text" id="${id}-website" name="website" tabindex="-1" autocomplete="off"></div>`;
}

// Cloudflare Turnstile widget for a form (design doc §2B). Rendered only
// when a public site key is configured: the key is public by design (it
// ships in the page), while the secret stays server-side. The hidden
// turnstileToken field is what app.js fills from the widget's response
// before POSTing; the Turnstile script tag ships in the page head
// (see build.js). Without a key this returns "" and the form works
// exactly as before — honeypot + hourly cap remain the protection.
export function turnstileWidgetHtml(siteKey) {
  if (!siteKey || !String(siteKey).trim()) return "";
  const key = String(siteKey).trim().replace(/"/g, "&quot;");
  return `<div class="cf-turnstile" data-sitekey="${key}"></div><input type="hidden" name="turnstileToken" value="">`;
}

// Values a form's data-form-type may carry — the submissions API only
// accepts contact/booking; "account" is the customer sign-up/sign-in
// forms, which app.js handles separately and never sends to the
// submissions endpoint; "store" is the shop checkout form, which
// store.js handles on the visitor's own device (no payment is taken)
// and app.js must never hijack.
export const FORM_TYPES = ["contact", "booking", "account", "store"];

/** Extract the window.FORGE_SITE config ({ siteKey, submitUrl }) from built HTML, if any. */
export function extractForgeSite(html) {
  const match = /window\.FORGE_SITE\s*=\s*\{([^}]*)\}/.exec(String(html));
  if (!match) return null;
  const body = match[1];
  const siteKey = /"siteKey"\s*:\s*"([^"]*)"/.exec(body)?.[1] || "";
  const submitUrl = /"submitUrl"\s*:\s*"([^"]*)"/.exec(body)?.[1] || "";
  return { siteKey, submitUrl };
}

// Phrases that claim a submission reached the business. Used by the
// build audit: with no delivery endpoint, none of these may appear in a
// rendered form success message.
const DELIVERY_CLAIMS = /has been sent|has been received|booking received|message sent|we('| a)?ll be in touch|we will get back to you/i;

// Button classes app.js / fx.js / store.js actually wire. Any other <button> in
// built output has no handler and is dead. forge-checkout-btn starts a
// Stripe Checkout session; forge-signout-btn signs the customer out.
// cart-open / cart-close open and close the shop cart drawer;
// store-add adds a product to the cart; store-qty changes a cart
// quantity; store-remove removes a cart line.
const WIRED_BUTTON_CLASSES = ["faq-question", "showcase-tab", "fx-carousel-btn", "forge-checkout-btn", "forge-signout-btn", "nav-toggle", "booking-modal-close", "cart-open", "cart-close", "store-add", "store-qty", "store-remove"];

/**
 * Dead-link audit for built output: every link must go somewhere real,
 * every in-page and cross-page anchor must resolve, every button must
 * be a form submit or a class the site JS wires, and every form must
 * have a success element whose copy does not claim a delivery that
 * never happened. Form wiring: a form with a siteKey must have a
 * submit URL to send to, and a page with a submit URL must have every
 * form typed (data-form-type) so the submission has a type. Key-less
 * (local-only) builds carry no submit URL, so those rules stay silent
 * for them. Returns a list of issues (empty = clean). Callers fail
 * the build on any issue.
 */
export function auditBuiltFiles(files) {
  const issues = [];
  const htmlFiles = Object.entries(files).filter(([path]) => path.endsWith(".html"));
  const idsByFile = new Map();
  for (const [path, content] of htmlFiles) {
    const ids = new Set();
    for (const m of String(content).matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]);
    idsByFile.set(path, ids);
  }
  for (const [path, content] of htmlFiles) {
    const html = String(content);
    const ids = idsByFile.get(path);
    // Submissions wiring for this page, if the build emitted it.
    const forgeSite = extractForgeSite(html);
    const hasSubmitUrl = !!(forgeSite && forgeSite.submitUrl);
    for (const m of html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>/gi)) {
      const href = m[1];
      if (!isRealHref(href)) {
        issues.push(`${path}: link with dead href "${href}"`);
        continue;
      }
      if (href.startsWith("#")) {
        const anchor = href.slice(1);
        if (anchor && !ids.has(anchor)) issues.push(`${path}: link to #${anchor} with no matching id on the page`);
        continue;
      }
      if (/^(https?:|mailto:|tel:)/i.test(href) || href === "/") continue;
      const hashAt = href.indexOf("#");
      const filePart = hashAt >= 0 ? href.slice(0, hashAt) : href;
      const anchor = hashAt >= 0 ? href.slice(hashAt + 1) : "";
      const targetFile = filePart.endsWith(".html") ? filePart : `${filePart}.html`;
      if (!Object.prototype.hasOwnProperty.call(files, targetFile)) {
        issues.push(`${path}: link to ${href} with no such page in the build`);
        continue;
      }
      if (anchor && !idsByFile.get(targetFile)?.has(anchor)) {
        issues.push(`${path}: link to ${href} with no matching id in ${targetFile}`);
      }
    }
    for (const m of html.matchAll(/<button\b([^>]*)>/gi)) {
      const attrs = m[1];
      const type = /type="([^"]*)"/i.exec(attrs)?.[1];
      if (type === "submit") continue;
      const cls = /class="([^"]*)"/i.exec(attrs)?.[1] || "";
      if (WIRED_BUTTON_CLASSES.some((wired) => cls.split(/\s+/).includes(wired))) continue;
      issues.push(`${path}: button with no handler (${m[0].slice(0, 80)})`);
    }
    for (const m of html.matchAll(/<form\b[^>]*id="([^"]+)"[^>]*>/gi)) {
      const formId = m[1];
      const tag = m[0];
      const formType = /data-form-type="([^"]*)"/i.exec(tag)?.[1] || "";
      const formSiteKey = /data-site-key="([^"]*)"/i.exec(tag)?.[1] || "";
      if (formSiteKey && !hasSubmitUrl) {
        issues.push(`${path}: form #${formId} has a siteKey but no submit URL`);
      }
      if (hasSubmitUrl && !formType) {
        issues.push(`${path}: form #${formId} has a submit URL but no data-form-type`);
      } else if (formType && !FORM_TYPES.includes(formType)) {
        issues.push(`${path}: form #${formId} has unknown data-form-type "${formType}"`);
      }
      if (!ids.has(`${formId}-success`)) {
        issues.push(`${path}: form #${formId} has no success message element`);
        continue;
      }
      const success = new RegExp(`<[^>]*id="${formId}-success"[^>]*>([\\s\\S]*?)<\\/p>`, "i").exec(html);
      // Delivery claims are only a lie when nothing delivers: a page
      // with a submit URL really does send the submission.
      if (success && !hasSubmitUrl && DELIVERY_CLAIMS.test(success[1])) {
        issues.push(`${path}: form #${formId} success copy claims a delivery that never happens`);
      }
    }
  }
  return issues;
}
