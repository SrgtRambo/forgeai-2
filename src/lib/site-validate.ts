// Deterministic checks of a draft against what the person asked for, and the repairs that need no model.
import type { PlanSection, SitePlan } from "./site-plan";
import { SECTION_TYPES } from "./site-plan";
import { briefFitIssue } from "./brief-fit";
import { PAGE_OPTIONS, personText, refuses, refusesPrices, type WebsiteRequest } from "./website-request";

export interface CheckResult {
  plan: SitePlan;
  /** Repairs made here, without a model. */
  fixes: string[];
  /** Problems only a fresh draft can solve. */
  issues: string[];
  /** Checks that passed, in plain words, for the stage list. */
  passed: string[];
}

const CLAIMS = /\b(award[- ]winning|number one|#1|no\.? ?1|best in (town|the city|the area|class)|world[- ]class|5[- ]star|five[- ]star|guarantee[ds]?|certified|licensed|insured|trusted by \d|\d+\+? (years|clients|customers|projects|weddings|happy))/i;
// Filler list: the Cudic brand-sheet banned-words list (2026-11-28). Kept in
// step with the same list in quality-score.ts and the generation prompt.
const FILLER = /\b(welcome to our website|we are passionate about|one[- ]stop shop|cutting[- ]edge|look no further|unlock your|elevate your|in today'?s fast[- ]paced|seamless|empower|supercharge|ecosystem|journey|delight|robust|revolutionary|game[- ]changing|next[- ]gen|unleash|effortless|all[- ]in[- ]one)/i;
// Explicit placeholder markers a finished site must never ship: lorem
// ipsum, bracketed or templated fill-ins, TBD/TODO, "your text here".
// Deliberately narrow so legitimate copy is never rejected; a marker the
// brief itself contains is the person's own text and is left alone.
export const PLACEHOLDER_RE = /lorem ipsum|dolor sit amet|\[(?:insert|your|add|business|company|brand|shop|restaurant|name|phone|email|address|city|date|price|tbd|todo|placeholder)[^\]]{0,40}\]|\{\{[^}]{0,40}\}\}|<%[^%]{0,40}%>|\$\{[^}]{0,40}\}|\b(?:TBD|TODO|FIXME)\b|\bX{3,}\b|\b(?:insert|add|enter) (?:your |a |the )?(?:text|description|business name|company name|tagline|photo|image|address|phone number|email) here\b|\byour (?:text|business name|company name|tagline|description|content) here\b|\bplaceholder (?:text|image|copy)\b|\bsample text\b/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const URL_RE = /\b(https?:\/\/|www\.)\S+/gi;
const MONEY = /([$€£¥]\s?\d[\d,.]*|\d[\d,.]*\s?(mxn|usd|eur|gbp|pesos|dollars|euros)\b)/gi;

// A sentence that attributes words to a named customer — "June P. says …",
// "Sam R. told us …", or a quoted span followed by a dash and a name.
// Customer quotes belong in the testimonials section only (which is
// itself gated on the brief supplying real quotes); anywhere else they
// are invented social proof, even when paraphrased from a real quote
// (R26). Shared with the gate in quality-score.ts.
export const QUOTE_ATTRIBUTION = /\b[A-Z][a-z]+ [A-Z]\.\s+(says|said|told|shared|reports?|raved?)\b|["“][^"”]{3,}["”]\s*[—–-]\s*[A-Z][a-z]+/;

const REQUIRES_PHOTOS = /\b(real|actual|genuine) (photos?|photography|photographs)\b|\bphotos? required\b/i;
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * How a draft value is proven to come from the brief, shared by the
 * repair step (checkPlan) and the gate (scoreDraft) so the two can never
 * drift apart again. The old rule was digit-substring matching, which a
 * longer number in the brief could game: facts containing "Parts line
 * 13035550148" let a draft invent "Call (303) 555-0148", because
 * "3035550148" is a substring of "13035550148" (audit R21).
 *
 * Phones match as whole numbers, not substrings: a source token only
 * counts as a phone when it looks like one — separators (+, spaces,
 * dashes, parens) — so a bare 11-digit part number never vouches for a
 * 10-digit phone. A leading 1 (country code) is stripped on both sides,
 * so "+1 (303) 555-0148" in the brief still vouches for "(303) 555-0148"
 * in the draft. Prices match by numeric value ($200 is not $1,200);
 * emails match as whole addresses, not substrings.
 */
export function normalizePhoneDigits(s: string): string {
  const d = digits(s);
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
}

/** A phone-like token in the brief only counts when it looks like a phone number — separators or a leading +. */
function looksLikePhone(token: string): boolean {
  return token.startsWith("+") || /[\s().-]/.test(token);
}

export function moneyValue(s: string): number | null {
  const raw = s.replace(/[^0-9.]/g, "");
  if (!raw || raw === ".") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export interface SourceContacts {
  emails: Set<string>;
  phones: Set<string>;
  prices: Set<number>;
}

/** The contact details and prices the brief actually supplies, as sets a draft value must belong to. */
export function sourceContacts(source: string): SourceContacts {
  const emails = new Set<string>();
  for (const m of source.match(EMAIL) ?? []) emails.add(m.replace(/\.+$/, "").toLowerCase());
  const phones = new Set<string>();
  for (const m of source.match(PHONE) ?? []) {
    if (looksLikePhone(m)) phones.add(normalizePhoneDigits(m));
  }
  const prices = new Set<number>();
  for (const m of source.match(MONEY) ?? []) {
    const v = moneyValue(m);
    if (v !== null) prices.add(v);
  }
  MONEY.lastIndex = 0;
  return { emails, phones, prices };
}

export function isInventedEmail(m: string, contacts: SourceContacts): boolean {
  return !contacts.emails.has(m.replace(/\.+$/, "").toLowerCase());
}

export function isInventedPhone(m: string, contacts: SourceContacts): boolean {
  return !contacts.phones.has(normalizePhoneDigits(m));
}

export function isInventedPrice(m: string, contacts: SourceContacts): boolean {
  const v = moneyValue(m);
  return v === null || !contacts.prices.has(v);
}

/** True when a phrase appears as whole words, not inside a longer word: "certified" in "uncertified" does not count. */
export function containsPhrase(haystackLower: string, phraseLower: string): boolean {
  const isWord = (c: string | undefined) => c !== undefined && /[a-z0-9]/.test(c);
  let from = 0;
  for (;;) {
    const i = haystackLower.indexOf(phraseLower, from);
    if (i < 0) return false;
    if (!isWord(haystackLower[i - 1]) && !isWord(haystackLower[i + phraseLower.length])) return true;
    from = i + 1;
  }
}

/** Drops each sentence of a text that fails a test; keeps the rest word for word. */
function dropSentences(text: string, bad: (sentence: string) => boolean): string {
  // Only split where a sentence really ends: the period in an initial
  // ("June P. says …") is not a sentence end, and splitting there hides
  // the attribution from the per-sentence checks (R26).
  const parts = text.split(/(?<=[.!?])\s+(?=[A-Z"“])/).filter(Boolean);
  return parts.filter((p) => !bad(p)).join(" ").trim();
}

/** Fail-closed check run after images are attached: a brief that requires real photos never passes on art alone.
 *  The model cannot fix this, so it is reported, not retried. Two more
 *  silent-drop cases fail the same way, so no generated site ships
 *  photo-less: a brief that asks for a gallery whose items all fell back
 *  to art (art never renders — the gallery would ship empty), and a draft
 *  with no real photo anywhere at all. */
export function photoRequirementIssue(plan: SitePlan, req: WebsiteRequest): string | null {
  const galleryItems = plan.sections.filter((s) => s.type === "gallery" || s.type === "portfolio").flatMap((s) => s.items);
  const hasRealPhoto = plan.sections.some(
    (s) => s.image?.kind === "photo" || s.items.some((i) => i.image?.kind === "photo"),
  );
  // A store whose products have no photos is a catalog of grey boxes:
  // product photos are part of the shop, not decoration.
  if (plan.store && !plan.store.products.some((p) => p.image?.kind === "photo")) {
    return "The store has no licensed photo for any product — real product photos are needed, or the shop would ship as a list of names and prices.";
  }
  if (req.features.includes("gallery") && !galleryItems.some((i) => i.image?.kind === "photo")) {
    return "The brief asks for a gallery, but no licensed photo could be loaded for it — real photos are needed, and the gallery would ship empty.";
  }
  if (!hasRealPhoto && REQUIRES_PHOTOS.test(personText(req))) {
    return "The brief requires real photos, but no relevant photo with a licence that allows commercial use and adaptation could be loaded.";
  }
  // Photos are optional here (no gallery, store or "real photos" requirement):
  // the site composes text-first and photoFallbackNotice tells the person.
  return null;
}

/** Plain notice for a draft that carries no photo because none was required and none loaded; otherwise null. */
export function photoFallbackNotice(plan: SitePlan, req: WebsiteRequest): string | null {
  const hasRealPhoto = plan.sections.some((s) => s.image?.kind === "photo" || s.items.some((i) => i.image?.kind === "photo"))
    || !!plan.store?.products.some((p) => p.image?.kind === "photo");
  if (hasRealPhoto || photoRequirementIssue(plan, req)) return null;
  return "No relevant licensed photo could be loaded, so this draft is text-first with no photos. Nothing was substituted. Generate again to retry photos, or require real photos in the brief to make that a hard rule.";
}

const NUMBER_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
/** A heading that states a count ("three easy steps") must match the list beneath it. */
export function countMismatch(s: PlanSection): string | null {
  if (!s.items.length) return null;
  const m = /\b(\d|two|three|four|five|six|seven|eight)\s+(?:[a-z-]+\s+){0,2}(steps?|services?|ways|reasons|repairs?|stages?|tips|options|plans)\b/i.exec(s.title);
  if (!m) return null;
  const n = NUMBER_WORDS[m[1]!.toLowerCase()] ?? Number(m[1]);
  return n && n !== s.items.length ? `The heading "${s.title}" says ${n} but the list has ${s.items.length}; make them match.` : null;
}

export function checkPlan(input: SitePlan, req: WebsiteRequest): CheckResult {
  const fixes: string[] = [], issues: string[] = [], passed: string[] = [];
  const source = personText(req);
  const sourceLower = source.toLowerCase();
  const contacts = sourceContacts(source);
  const noPrices = refusesPrices(req);
  const quotesGiven = /["“”']/.test(req.facts) || /\btestimonial|review|quote/i.test(req.facts);
  const noTestimonials = refuses(req, /testimonials?|reviews?/i) || !req.features.includes("testimonials") || !quotesGiven;
  const hoursGiven = req.demoMode || /\d|mon|tue|wed|thu|fri|sat|sun|daily|open/i.test(`${req.facts}\n${req.sourceSite?.summary ?? ""}`);

  const invented = (s: string) => {
    const e = s.match(EMAIL)?.some((m) => isInventedEmail(m, contacts));
    const p = s.match(PHONE)?.some((m) => isInventedPhone(m, contacts));
    const u = URL_RE.test(s); URL_RE.lastIndex = 0;
    const money = (s.match(MONEY) ?? []).some((m) => noPrices || (!req.demoMode && isInventedPrice(m, contacts)));
    MONEY.lastIndex = 0;
    const claim = CLAIMS.exec(s);
    const c = !!claim && !containsPhrase(sourceLower, claim[0].toLowerCase());
    const ph = PLACEHOLDER_RE.exec(s);
    const placeholder = !!ph && !sourceLower.includes(ph[0].toLowerCase());
    return { e: !!e, p: !!p, u, money, c, placeholder, filler: FILLER.test(s), q: QUOTE_ATTRIBUTION.test(s) };
  };
  const counts = { contact: 0, price: 0, claim: 0, filler: 0, testimonials: 0, hours: 0, avoided: 0, quotes: 0, emptied: 0, placeholder: 0 };
  const avoidPhrases = req.mustAvoid.split(/[,;\n]/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 3 && s.split(/\s+/).length <= 4);

  // Customer quotes are cleaned out of all copy except testimonials
  // items: the testimonials section is the only place quotes render, and
  // it is itself gated on the brief supplying real ones (R26).
  const cleanText = (t: string, allowQuotes = false) => dropSentences(t, (s) => {
    const f = invented(s);
    if (f.e || f.p || f.u) counts.contact++;
    if (f.money) counts.price++;
    if (f.c) counts.claim++;
    if (f.filler) counts.filler++;
    if (f.placeholder) counts.placeholder++;
    if (f.q && !allowQuotes) counts.quotes++;
    const avoided = avoidPhrases.some((a) => s.toLowerCase().includes(a));
    if (avoided) counts.avoided++;
    return f.e || f.p || f.u || f.money || f.c || f.placeholder || f.filler || (f.q && !allowQuotes) || avoided;
  });

  const pages = input.pages.map((page) => ({
    ...page,
    sections: page.sections.flatMap((s): PlanSection[] => {
      if (s.type === "testimonials" && noTestimonials) { counts.testimonials++; return []; }
      if (s.type === "hours" && !hoursGiven) { counts.hours++; return []; }
      const items = s.items.map((i) => {
        let price = i.price;
        if (price && (noPrices || (!req.demoMode && (isInventedPrice(price, contacts) || moneyValue(price) === null)))) { price = null; counts.price++; }
        const hadText = i.text.trim().length > 0;
        const text = cleanText(i.text, s.type === "testimonials");
        // Cleaning stripped the item's whole text (it was an invented
        // claim, filler, or a customer quote): the item has no substance
        // left. Drop it rather than shipping a title over an empty
        // paragraph — unless an image, a price, or an image query still
        // carries it (R25).
        const emptied = hadText && !text && !i.image && !i.imageQuery && !price;
        if (emptied) counts.emptied++;
        return { title: cleanText(i.title, s.type === "testimonials"), text, price, imageQuery: i.imageQuery ?? null, image: i.image ?? null, _emptied: emptied };
        // Same rule as cleanSections in site-plan.ts: an item that carries
        // only an imageQuery is a gallery photo, not an empty item.
      }).filter((i) => (i.title || i.text || i.imageQuery) && !i._emptied).map(({ _emptied, ...i }) => i);
      return [{ ...s, title: cleanText(s.title) || s.title.replace(URL_RE, "").replace(EMAIL, ""), body: cleanText(s.body), items, cta: s.cta && (invented(s.cta).e || invented(s.cta).u || invented(s.cta).placeholder) ? null : s.cta }];
    }).filter((s) => s.title || s.body || s.items.length),
  })).filter((p) => p.sections.length > 0);

  // Store copy gets the same cleaning as section copy: invented claims
  // and filler sentences are dropped from product descriptions, never
  // shipped. Prices are checked separately below (they cannot be
  // "cleaned" — a store without prices is broken, so that is an issue).
  let store = input.store ?? null;
  if (store) {
    store = {
      ...store,
      announcement: store.announcement ? cleanText(store.announcement) : null,
      shippingNote: cleanText(store.shippingNote),
      returnsNote: cleanText(store.returnsNote),
      products: store.products.map((p) => ({ ...p, name: cleanText(p.name) || p.name, description: cleanText(p.description) })),
    };
  }

  if (counts.contact) fixes.push(`Removed ${counts.contact} contact detail${counts.contact > 1 ? "s" : ""} or link${counts.contact > 1 ? "s" : ""} you did not give`);
  else passed.push("No invented emails, phone numbers or links");
  if (counts.price) fixes.push(noPrices ? `Removed ${counts.price} price${counts.price > 1 ? "s" : ""}, as you asked for none` : `Removed ${counts.price} price${counts.price > 1 ? "s" : ""} not in your facts`);
  else passed.push(noPrices ? "No prices, as you asked" : req.demoMode ? "Any demo prices are illustrative" : "Only prices from your facts");
  if (counts.claim) fixes.push(`Removed ${counts.claim} unsupported claim${counts.claim > 1 ? "s" : ""} (awards, guarantees, years)`);
  else passed.push("No invented awards, guarantees or numbers");
  if (counts.placeholder) fixes.push(`Removed ${counts.placeholder} placeholder line${counts.placeholder > 1 ? "s" : ""} (lorem ipsum, [brackets], TBD) rather than ship it`);
  else passed.push("No placeholder text");
  if (counts.filler) fixes.push(`Cut ${counts.filler} generic filler sentence${counts.filler > 1 ? "s" : ""}`);
  if (counts.quotes) fixes.push(`Removed ${counts.quotes} customer quote${counts.quotes > 1 ? "s" : ""} from page and product copy — customer quotes only appear in testimonials, from the quotes you gave`);
  if (counts.emptied) fixes.push(`Removed ${counts.emptied} item${counts.emptied > 1 ? "s" : ""} whose text was entirely invented, filler, or a quote`);
  if (counts.avoided) fixes.push(`Removed ${counts.avoided} sentence${counts.avoided > 1 ? "s" : ""} mentioning what you asked to avoid`);
  if (counts.testimonials) fixes.push(quotesGiven ? "Removed testimonials, as you asked" : "Left out testimonials: no real quotes were given");
  if (counts.hours) fixes.push("Removed opening hours: none were given");

  // Navigation: unique, short labels and the home page first.
  const homeIdx = pages.findIndex((p) => p.key === "home");
  if (homeIdx > 0) pages.unshift(...pages.splice(homeIdx, 1));
  if (pages[0]) pages[0] = { ...pages[0], label: pages[0].label || "Home" };

  const home = pages[0];
  if (!home || home.sections[0]?.type !== "hero") issues.push("The home page must open with a hero section.");
  else passed.push("Home page opens with a clear hero");
  if (home?.sections[0]?.type === "hero" && !home.sections[0].cta) issues.push("The hero needs a call-to-action button for the main goal.");
  else if (home?.sections[0]?.type === "hero") passed.push("Hero has a call to action");

  const all = pages.flatMap((p) => p.sections);
  const missing = req.pages.filter((id) => {
    const opt = PAGE_OPTIONS.find((o) => o.id === id);
    if (!opt) return false;
    return req.layout === "multi" ? !pages.some((p) => p.key === id) : !all.some((s) => s.type === opt.section);
  });
  if (missing.length) issues.push(`Missing requested ${req.layout === "multi" ? "pages" : "sections"}: ${missing.join(", ")}.`);
  else passed.push(`Every requested ${req.layout === "multi" ? "page" : "section"} is there`);
  if (req.features.includes("process")) {
    const process = all.filter((s) => s.type === "process");
    if (!process.length) issues.push("Add a 'process' section with the steps a customer takes.");
    else if (process[0]!.items.length < 3 || process[0]!.items.length > 4) issues.push("The process section needs 3 or 4 steps.");
    else passed.push("Process section with 3–4 steps");
  }
  if (req.features.includes("contact-form") && !all.some((s) => s.type === "contact")) issues.push("Add a 'contact' section to hold the inquiry form.");
  // Positive completeness: every selected feature must survive as a section.
  // (The drops above are the guard against invented content; these checks
  // catch the opposite failure — a requested section that never appeared.)
  if (req.features.includes("testimonials") && quotesGiven) {
    const t = all.filter((s) => s.type === "testimonials");
    if (!t.length) issues.push("Add a 'testimonials' section with at least 3 quotes from the facts.");
    else if (t[0]!.items.length < 3) issues.push("The testimonials section needs at least 3 quotes.");
    else passed.push("Testimonials section with 3 or more quotes");
  }
  if (req.features.includes("hours") && hoursGiven) {
    if (!all.some((s) => s.type === "hours")) issues.push("Add an 'hours' section with the opening hours from the facts.");
    else passed.push("Opening hours section is there");
  }
  if (req.features.includes("gallery") && !all.some((s) => s.type === "gallery")) issues.push("Add a 'gallery' section for the photo gallery.");
  // Rendered gallery: every item needs a real credited photo or intentional art, never a bare tile.
  const galleries = all.filter((s) => s.type === "gallery" || s.type === "portfolio");
  if (req.features.includes("gallery") && galleries.length) {
    const items = galleries.flatMap((s) => s.items);
    const bare = items.filter((i) => !i.image).length;
    const photos = items.filter((i) => i.image?.kind === "photo").length;
    if (bare) issues.push(`${bare} gallery item${bare > 1 ? "s have" : " has"} no image or visual.`);
    else passed.push(photos ? `Gallery: ${photos} of ${items.length} items use credited photos; the rest use site-specific art` : "Gallery uses site-specific art, not photos");
  }
  if (req.features.includes("cta") && !all.some((s) => s.type === "cta")) issues.push("Add a 'cta' band for the call to action.");
  // A store that cannot sell must not ship: the goal is selling, or the
  // store feature was selected, so the draft needs a real catalog.
  const wantsStore = req.features.includes("store") || req.goal === "sell";
  if (wantsStore) {
    if (!store) {
      issues.push("Add a 'store' with 4 to 8 products in 2 to 4 collections — the site is meant to sell, but the draft has no catalog.");
    } else {
      if (store.products.length < 4) issues.push(`The store needs at least 4 products; it has ${store.products.length}.`);
      const unpriced = store.products.filter((p) => !p.priceCents || p.priceCents <= 0).length;
      if (unpriced) issues.push(`${unpriced} product${unpriced > 1 ? "s have" : " has"} no price.`);
      if (noPrices) issues.push("A store needs prices, but prices are turned off for this site.");
      else if (!req.demoMode) {
        // Provenance is checked on the dollar amount, not the cents:
        // $28 is 2800 cents, but the facts say "28" — and $28 is not
        // $128, so the comparison is numeric equality, not a digit
        // substring (same hole as the phone check, R21).
        const inventedPrices = store.products.filter((p) => {
          // Unpriced products are already reported by the check above;
          // only a priced product can have an invented price.
          if (!p.priceCents || p.priceCents <= 0) return false;
          return !contacts.prices.has(p.priceCents / 100);
        }).length;
        if (inventedPrices) issues.push(`${inventedPrices} product price${inventedPrices > 1 ? "s are" : " is"} not in the facts given.`);
      }
      const undescribed = store.products.filter((p) => !p.description.trim()).length;
      if (undescribed) issues.push(`${undescribed} product${undescribed > 1 ? "s have" : " has"} no description.`);
      const badCollections = store.products.filter((p) => !store.collections.some((c) => c.id === p.collectionId)).length;
      if (badCollections) issues.push(`${badCollections} product${badCollections > 1 ? "s point" : " points"} at a collection that does not exist.`);
    }
  }
  // Inner pages need more than one section: a single-section inner page
  // reads as a stub next to the full home page (the scorer wants three;
  // two is the hard floor — below that the draft is retried, not shipped).
  if (req.layout === "multi") {
    const thin = pages.filter((p) => p.key !== "home" && p.sections.length < 2).map((p) => p.key);
    if (thin.length) issues.push(`These pages have only one section and read as stubs: ${thin.join(", ")}. Give each at least two sections (three is better).`);
  }
  // Every section type must be one the builder supports (variants are picked
  // downstream; the catalog check itself lives in backend/src/site/spec.js).
  if (all.some((s) => !(SECTION_TYPES as readonly string[]).includes(s.type))) issues.push("The draft uses a section type the builder does not support.");
  else passed.push("Every section type is one the builder supports");
  for (const s of all) { const c = countMismatch(s); if (c) issues.push(c); }
  if (!all.some(countMismatch)) passed.push("Heading numbers match their lists");
  const leftover = all.filter((x) => PLACEHOLDER_RE.test(`${x.title} ${x.body}`) && !PLACEHOLDER_RE.test(sourceLower)).length;
  if (leftover) issues.push("A heading still holds placeholder text; write real, specific copy for it.");
  if (all.length < 3) issues.push("The draft needs at least three sections.");
  if (req.layout === "multi" && pages.some((p) => p.sections.length === 0)) issues.push("Every page needs at least one section.");
  const short = all.filter((s) => s.type !== "cta" && !s.body && s.items.length === 0).length;
  if (short > 1) issues.push("Several sections have no copy; write one to three specific sentences for each.");

  const fit = briefFitIssue({ ...input, pages, sections: all, store } as SitePlan, req);
  if (fit) issues.push(fit); else passed.push("Services match the business named in the brief");

  const plan: SitePlan = { ...input, pages, sections: all, contactForm: req.features.includes("contact-form"), store };
  return { plan, fixes, issues, passed };
}
