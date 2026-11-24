// Deterministic checks of a draft against what the person asked for, and the repairs that need no model.
import type { PlanSection, SitePlan } from "./site-plan";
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
const FILLER = /\b(welcome to our website|we are passionate about|one[- ]stop shop|cutting[- ]edge|look no further|unlock your|elevate your|in today'?s fast[- ]paced)/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const URL_RE = /\b(https?:\/\/|www\.)\S+/gi;
const MONEY = /([$€£¥]\s?\d[\d,.]*|\d[\d,.]*\s?(mxn|usd|eur|gbp|pesos|dollars|euros)\b)/gi;

const digits = (s: string) => s.replace(/\D/g, "");

/** Drops each sentence of a text that fails a test; keeps the rest word for word. */
function dropSentences(text: string, bad: (sentence: string) => boolean): string {
  const parts = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.filter((p) => !bad(p)).join(" ").trim();
}

export function checkPlan(input: SitePlan, req: WebsiteRequest): CheckResult {
  const fixes: string[] = [], issues: string[] = [], passed: string[] = [];
  const source = personText(req);
  const sourceLower = source.toLowerCase();
  const sourceDigits = digits(source);
  const noPrices = refusesPrices(req);
  const quotesGiven = /["“”']/.test(req.facts) || /\btestimonial|review|quote/i.test(req.facts);
  const noTestimonials = refuses(req, /testimonials?|reviews?/i) || !req.features.includes("testimonials") || !quotesGiven;
  const hoursGiven = req.demoMode || /\d|mon|tue|wed|thu|fri|sat|sun|daily|open/i.test(req.facts);

  const invented = (s: string) => {
    const e = s.match(EMAIL)?.some((m) => !sourceLower.includes(m.replace(/\.+$/, "").toLowerCase()));
    const p = s.match(PHONE)?.some((m) => !sourceDigits.includes(digits(m)));
    const u = URL_RE.test(s); URL_RE.lastIndex = 0;
    const money = (s.match(MONEY) ?? []).some((m) => noPrices || (!req.demoMode && !sourceDigits.includes(digits(m))));
    MONEY.lastIndex = 0;
    const claim = CLAIMS.exec(s);
    const c = !!claim && !sourceLower.includes(claim[0].toLowerCase());
    return { e: !!e, p: !!p, u, money, c, filler: FILLER.test(s) };
  };
  const counts = { contact: 0, price: 0, claim: 0, filler: 0, testimonials: 0, hours: 0, avoided: 0 };
  const avoidPhrases = req.mustAvoid.split(/[,;\n]/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 3 && s.split(/\s+/).length <= 4);

  const cleanText = (t: string) => dropSentences(t, (s) => {
    const f = invented(s);
    if (f.e || f.p || f.u) counts.contact++;
    if (f.money) counts.price++;
    if (f.c) counts.claim++;
    if (f.filler) counts.filler++;
    const avoided = avoidPhrases.some((a) => s.toLowerCase().includes(a));
    if (avoided) counts.avoided++;
    return f.e || f.p || f.u || f.money || f.c || f.filler || avoided;
  });

  const pages = input.pages.map((page) => ({
    ...page,
    sections: page.sections.flatMap((s): PlanSection[] => {
      if (s.type === "testimonials" && noTestimonials) { counts.testimonials++; return []; }
      if (s.type === "hours" && !hoursGiven) { counts.hours++; return []; }
      const items = s.items.map((i) => {
        let price = i.price;
        if (price && (noPrices || (!req.demoMode && (!sourceDigits.includes(digits(price)) || digits(price) === "")))) { price = null; counts.price++; }
        return { title: cleanText(i.title), text: cleanText(i.text), price };
      }).filter((i) => i.title || i.text);
      return [{ ...s, title: cleanText(s.title) || s.title.replace(URL_RE, "").replace(EMAIL, ""), body: cleanText(s.body), items, cta: s.cta && invented(s.cta).e ? null : s.cta }];
    }).filter((s) => s.title || s.body || s.items.length),
  })).filter((p) => p.sections.length > 0);

  if (counts.contact) fixes.push(`Removed ${counts.contact} contact detail${counts.contact > 1 ? "s" : ""} or link${counts.contact > 1 ? "s" : ""} you did not give`);
  else passed.push("No invented emails, phone numbers or links");
  if (counts.price) fixes.push(noPrices ? `Removed ${counts.price} price${counts.price > 1 ? "s" : ""}, as you asked for none` : `Removed ${counts.price} price${counts.price > 1 ? "s" : ""} not in your facts`);
  else passed.push(noPrices ? "No prices, as you asked" : req.demoMode ? "Any demo prices are illustrative" : "Only prices from your facts");
  if (counts.claim) fixes.push(`Removed ${counts.claim} unsupported claim${counts.claim > 1 ? "s" : ""} (awards, guarantees, years)`);
  else passed.push("No invented awards, guarantees or numbers");
  if (counts.filler) fixes.push(`Cut ${counts.filler} generic filler sentence${counts.filler > 1 ? "s" : ""}`);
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

  const all = pages.flatMap((p) => p.sections);
  const missing = req.pages.filter((id) => {
    const opt = PAGE_OPTIONS.find((o) => o.id === id);
    if (!opt) return false;
    return req.layout === "multi" ? !pages.some((p) => p.key === id) : !all.some((s) => s.type === opt.section);
  });
  if (missing.length) issues.push(`Missing requested ${req.layout === "multi" ? "pages" : "sections"}: ${missing.join(", ")}.`);
  else passed.push(`Every requested ${req.layout === "multi" ? "page" : "section"} is there`);
  if (req.features.includes("process") && !all.some((s) => s.type === "process")) issues.push("Add a 'process' section with the steps a customer takes.");
  if (req.features.includes("contact-form") && !all.some((s) => s.type === "contact")) issues.push("Add a 'contact' section to hold the inquiry form.");
  if (all.length < 3) issues.push("The draft needs at least three sections.");
  if (req.layout === "multi" && pages.some((p) => p.sections.length === 0)) issues.push("Every page needs at least one section.");
  const short = all.filter((s) => s.type !== "cta" && !s.body && s.items.length === 0).length;
  if (short > 1) issues.push("Several sections have no copy; write one to three specific sentences for each.");

  const plan: SitePlan = { ...input, pages, sections: all, contactForm: req.features.includes("contact-form") };
  return { plan, fixes, issues, passed };
}
