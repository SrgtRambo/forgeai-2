// What a person asks for in the Website Builder's guided flow: their own words plus fixed choices.
export const GOALS = [
  { id: "leads", label: "Get enquiries", hint: "Visitors contact you or ask for a quote" },
  { id: "bookings", label: "Take bookings", hint: "Visitors book a visit, table or appointment" },
  { id: "showcase", label: "Show your work", hint: "A portfolio that wins new clients" },
  { id: "inform", label: "Inform customers", hint: "Services, hours and how to find you" },
  { id: "visit", label: "Bring people in", hint: "Footfall to a shop, studio or venue" },
  { id: "sell", label: "Sell products online", hint: "A working shop: catalog, cart and checkout" },
] as const;

export const PAGE_OPTIONS = [
  { id: "about", label: "About", section: "about" },
  { id: "services", label: "Services", section: "services" },
  { id: "shop", label: "Shop", section: "shop" },
  { id: "menu", label: "Menu or products", section: "menu" },
  { id: "portfolio", label: "Portfolio", section: "portfolio" },
  { id: "faq", label: "FAQ", section: "faq" },
  { id: "contact", label: "Contact", section: "contact" },
] as const;

export const FEATURE_OPTIONS = [
  { id: "contact-form", label: "Contact or inquiry form" },
  { id: "process", label: "How it works steps" },
  { id: "gallery", label: "Photo gallery" },
  { id: "hours", label: "Opening hours (from your facts)" },
  { id: "testimonials", label: "Testimonials (only quotes you give)" },
  { id: "cta", label: "Call-to-action band" },
  { id: "store", label: "Online store: product catalog, cart and checkout" },
] as const;

export const PERSONALITIES = ["Friendly", "Professional", "Premium", "Playful", "Calm", "Bold", "Trustworthy", "Modern", "Traditional"] as const;

export const STYLE_OPTIONS = [
  { id: "clean", label: "Modern minimal", hint: "Crisp, white space, sharp type" },
  { id: "warm", label: "Warm & friendly", hint: "Soft cream tones, rounded shapes" },
  { id: "bold", label: "Bold & confident", hint: "Dark hero, large type, strong colour" },
  { id: "elegant", label: "Elegant & refined", hint: "Serif headings, fine lines" },
  { id: "muted", label: "Soft & muted", hint: "Quiet colours, calm rhythm" },
] as const;

export const COLOR_OPTIONS = [
  { id: "auto", label: "Let ForgeAI choose", hex: null },
  { id: "blue", label: "Blue", hex: "#2563eb" },
  { id: "teal", label: "Teal", hex: "#0f766e" },
  { id: "green", label: "Green", hex: "#16a34a" },
  { id: "sage", label: "Sage", hex: "#6b7f6a" },
  { id: "amber", label: "Amber", hex: "#d97706" },
  { id: "sand", label: "Sand", hex: "#9a7b5f" },
  { id: "rose", label: "Rose", hex: "#e11d48" },
  { id: "violet", label: "Violet", hex: "#7c3aed" },
  { id: "slate", label: "Slate", hex: "#334155" },
] as const;

export const TEXT_LIMITS = { name: 80, industry: 60, description: 500, audience: 200, references: 160, facts: 400, mustInclude: 250, mustAvoid: 250 } as const;

export interface WebsiteRequest {
  name: string;
  industry: string;
  description: string;
  audience: string;
  personality: string[];
  references: string;
  goal: string;
  pages: string[];
  features: string[];
  facts: string;
  noPrices: boolean;
  mustInclude: string;
  mustAvoid: string;
  style: string;
  accent: string;
  layout: "multi" | "single";
  density: "spacious" | "compact";
  /** Fictional illustrative content is allowed only when the user explicitly enables this. */
  demoMode: boolean;
  /** The owner's existing website, read by "Improve my existing website":
   *  the URL plus the grounded facts extracted from it. The new draft is a
   *  fresh Forge site built from these facts — the live site is never touched. */
  sourceSite?: { url: string; summary: string; improvements: string[] };
}

export const emptyRequest = (): WebsiteRequest => ({
  name: "", industry: "", description: "", audience: "", personality: [], references: "",
  goal: "leads", pages: ["about", "services", "contact"], features: ["contact-form"], facts: "", noPrices: false,
  mustInclude: "", mustAvoid: "", style: "clean", accent: "auto", layout: "multi", density: "spacious", demoMode: false,
  sourceSite: undefined,
});

/** mustAvoid terms derived from what was NOT selected, so a request never bans
 *  a feature it also asks for. Universal bans (invented contact details,
 *  unsupported awards) always stay; "prices" stays only when prices are
 *  refused; "testimonials" only when that feature is off; "opening hours"
 *  only when that feature is off. */
export function deriveMustAvoid(features: string[], noPrices: boolean): string {
  const terms = ["invented contact details", "unsupported awards"];
  if (noPrices) terms.push("prices");
  if (!features.includes("testimonials")) terms.push("testimonials");
  if (!features.includes("hours")) terms.push("opening hours");
  return terms.join(", ");
}

/** Local-only fictional answers for trying every Website Builder step.
 *  The answers are deliberately complete and non-contradictory: every
 *  feature is selected, the facts carry the hours and quotes those
 *  features need, and mustAvoid is derived from what is NOT selected. */
export const sampleWebsiteRequest = (): WebsiteRequest => {
  const features = ["contact-form", "process", "gallery", "hours", "testimonials", "cta"];
  return {
    ...emptyRequest(),
    name: "Crumb & Craft Bakery",
    industry: "Bakery",
    description: "Sourdough, pastries and celebration cakes, baked each morning in Lyons in small batches. Order ahead for pickup.",
    audience: "Neighbours and visitors who want fresh bread and cakes",
    personality: ["Friendly", "Traditional"],
    goal: "visit",
    pages: ["about", "services", "contact"],
    features,
    facts: "Open Tue–Sun 7:00–15:00, closed Mondays. Email hello@crumbcraft.example. Phone (303) 555-0147. \"The sourdough is the real thing, crusty outside and soft inside.\" — Ruth B., neighbour. \"I plan my Saturday around their cinnamon buns.\" — Tom H., regular. \"They made our wedding cake exactly as we asked.\" — Maya and Leo, married in June.",
    noPrices: true,
    mustInclude: "Say when the oven opens.",
    mustAvoid: deriveMustAvoid(features, true),
    style: "warm",
    accent: "amber",
    layout: "multi",
    density: "spacious",
    demoMode: false,
  };
};

/** A fictional shop brief for trying the store builder: a plant shop
 *  with real products, prices and collections in the facts, so the
 *  generated store has something true to sell. Demo mode on. */
export const sampleStoreRequest = (): WebsiteRequest => {
  // "hours" is selected: the facts carry the opening hours, and the
  // store golden has hours sections — without it, mustAvoid contains
  // "opening hours" and checkPlan counts the hours title as a sentence
  // to remove (2026-12-03).
  const features = ["contact-form", "process", "gallery", "hours", "testimonials", "cta", "store"];
  return {
    ...emptyRequest(),
    name: "Fern & Field Plant Shop",
    industry: "Plant shop",
    description: "Indoor plants, pots and plant care supplies, sold online for local pickup in Lyons and delivery across Boulder County.",
    audience: "People in Lyons and Boulder County who want plants that survive",
    personality: ["Friendly", "Calm"],
    goal: "sell",
    pages: ["about", "shop", "contact"],
    features,
    facts: "Open Tue–Sun 9:00–17:00. Email hello@fernfield.example. Phone (303) 555-0131. Free local pickup in Lyons. Plants: Monstera deliciosa $28, Snake plant $22, Pothos $16, Fiddle-leaf fig $48, Calathea $26, Ceramic pot $18, Watering can $24, Plant food $12. \"My monstera arrived packed like treasure and is thriving.\" — June P., customer. \"They told me exactly how much light my flat gets before I bought.\" — Sam R., customer. \"The snake plant survived my holidays.\" — Ana M., customer.",
    noPrices: false,
    mustInclude: "Say pickup in Lyons is free.",
    mustAvoid: deriveMustAvoid(features, false),
    style: "warm",
    accent: "green",
    layout: "multi",
    density: "spacious",
    demoMode: true,
  };
};

/** Fill sample answers without overwriting anything the person typed or chose: text only where empty,
 *  choices only where untouched this session. Never turns Demo mode on. */
export function mergeSampleWebsite(r: WebsiteRequest, touched: ReadonlySet<string>): { next: WebsiteRequest; filled: number; kept: number } {
  const s = sampleWebsiteRequest();
  const next: WebsiteRequest = { ...r };
  let filled = 0, kept = 0;
  const textKeys = ["name", "industry", "description", "audience", "references", "facts", "mustInclude"] as const;
  for (const k of textKeys) { if (r[k].trim()) kept++; else { next[k] = s[k]; filled++; } }
  if (r.personality.length) kept++; else { next.personality = s.personality; filled++; }
  if (r.mustAvoid.trim()) kept++;
  const choice = <K extends "goal" | "pages" | "features" | "noPrices" | "style" | "accent" | "layout" | "density">(k: K) => {
    if (touched.has(k)) kept++; else { next[k] = s[k]; filled++; }
  };
  (["goal", "pages", "features", "noPrices", "style", "accent", "layout", "density"] as const).forEach(choice);
  if (!r.mustAvoid.trim()) { next.mustAvoid = deriveMustAvoid(next.features, next.noPrices); filled++; }
  return { next, filled, kept };
}

const txt = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/<[^>]*>/g, "").trim().slice(0, max) : "");
const pick = <T extends { id: string }>(opts: readonly T[], v: unknown, fallback: string) =>
  opts.find((o) => o.id === v)?.id ?? fallback;
const many = (opts: readonly { id: string }[], v: unknown) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && opts.some((o) => o.id === x)))] : [];

export function cleanRequest(raw: unknown): WebsiteRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = txt(r.name, TEXT_LIMITS.name);
  if (!name) return null;
  // The source-site read: bounded, and dropped unless it carries both a
  // URL and a summary — a half-stored read must not reach the brief.
  const src = r.sourceSite && typeof r.sourceSite === "object" ? (r.sourceSite as Record<string, unknown>) : null;
  const sourceSite = src && typeof src.url === "string" && src.url.trim() && typeof src.summary === "string" && src.summary.trim()
    ? {
      url: src.url.trim().slice(0, 300),
      summary: src.summary.replace(/<[^>]*>/g, "").trim().slice(0, 1500),
      improvements: Array.isArray(src.improvements)
        ? src.improvements.filter((x): x is string => typeof x === "string").map((x) => x.replace(/<[^>]*>/g, "").trim().slice(0, 200)).filter(Boolean).slice(0, 6)
        : [],
    }
    : undefined;
  return {
    name,
    industry: txt(r.industry, TEXT_LIMITS.industry),
    description: txt(r.description, TEXT_LIMITS.description),
    audience: txt(r.audience, TEXT_LIMITS.audience),
    personality: Array.isArray(r.personality) ? r.personality.filter((p): p is string => (PERSONALITIES as readonly string[]).includes(p as string)).slice(0, 3) : [],
    references: txt(r.references, TEXT_LIMITS.references),
    goal: pick(GOALS, r.goal, "leads"),
    pages: many(PAGE_OPTIONS, r.pages),
    features: many(FEATURE_OPTIONS, r.features),
    facts: txt(r.facts, TEXT_LIMITS.facts),
    noPrices: r.noPrices === true,
    mustInclude: txt(r.mustInclude, TEXT_LIMITS.mustInclude),
    mustAvoid: txt(r.mustAvoid, TEXT_LIMITS.mustAvoid),
    style: pick(STYLE_OPTIONS, r.style, "clean"),
    accent: pick(COLOR_OPTIONS, r.accent, "auto"),
    layout: r.layout === "single" ? "single" : "multi",
    density: r.density === "compact" ? "compact" : "spacious",
    demoMode: r.demoMode === true,
    sourceSite,
  };
}

/** Everything the person typed, in one string: the only source a fact in the draft may come from.
 *  The source-site summary counts too — it is the owner's own published facts, read from their site. */
export const personText = (r: WebsiteRequest) =>
  [r.name, r.industry, r.description, r.audience, r.references, r.facts, r.mustInclude, r.sourceSite?.summary ?? ""].join("\n");

/** Prices are refused when the box is ticked or the person's own words say so. */
export const refusesPrices = (r: WebsiteRequest) =>
  r.noPrices || /\bno prices?\b|without prices?|don'?t (show|list) prices?|no pricing/i.test([r.description, r.mustAvoid, r.mustInclude].join(" "));

export const refuses = (r: WebsiteRequest, word: RegExp) => word.test(r.mustAvoid) || new RegExp(`\\bno ${word.source}`, "i").test(r.description);

const label = <T extends { id: string; label: string }>(opts: readonly T[], id: string) => opts.find((o) => o.id === id)?.label ?? id;

/** Follow-up questions the Studio asks before generating, instead of
 *  guessing or silently dropping a section. Purely deterministic: no
 *  model call, no cost. Each question names the gap, why it matters,
 *  which field the answer belongs in, and — where one exists — the
 *  one-click fix that resolves it. */
export interface ClarificationFix {
  label: string;
  apply: (r: WebsiteRequest) => WebsiteRequest;
}
export interface Clarification {
  id: string;
  question: string;
  why: string;
  /** Request field the answer belongs in. */
  field: "facts" | "mustAvoid" | "mustInclude" | "audience" | "description" | "features";
  fix?: ClarificationFix;
}

const quotedSegments = (facts: string) => facts.match(/"[^"]+"|“[^”]+”/g) ?? [];
const hasHoursText = (facts: string) => /\d|mon|tue|wed|thu|fri|sat|sun|daily|open/i.test(facts);
const hasContactText = (facts: string) => /@|\+?\d[\d\s().-]{7,}\d|\bst\.|street|avenue|road|lane|www\.|https?:/i.test(facts);
const removeAvoidTerm = (mustAvoid: string, term: RegExp) =>
  mustAvoid.split(/[,;\n]/).map((s) => s.trim()).filter((s) => s && !term.test(s.toLowerCase())).join(", ");

export function findClarifications(r: WebsiteRequest): Clarification[] {
  const out: Clarification[] = [];
  const quotes = quotedSegments(r.facts);
  // Facts the owner gave plus facts read from their own site: both count
  // as given, so a source-backed request is not asked for what it has.
  // (Quotes stay facts-only — Forge never copies quotes off a site.)
  const givenText = [r.facts, r.sourceSite?.summary ?? ""].join("\n");
  if (r.features.includes("testimonials") && quotes.length === 0) {
    out.push({
      id: "testimonials-quotes",
      question: "You selected Testimonials, but gave no customer quotes. Add 2–3 quotes, or remove Testimonials?",
      why: "Testimonials can only use quotes you supply — without them the section is left out of the draft.",
      field: "facts",
      fix: { label: "Remove Testimonials", apply: (x) => ({ ...x, features: x.features.filter((f) => f !== "testimonials") }) },
    });
  } else if (r.features.includes("testimonials") && quotes.length < 3) {
    out.push({
      id: "testimonials-more-quotes",
      question: `You gave ${quotes.length} ${quotes.length === 1 ? "quote" : "quotes"} — the section works best with 3 or more. Add ${3 - quotes.length} more?`,
      why: "A testimonials section with a single quote looks thin; three or more reads as real feedback.",
      field: "facts",
    });
  }
  if (r.features.includes("hours") && !hasHoursText(givenText)) {
    out.push({
      id: "hours-missing",
      question: "You selected Opening hours, but the facts have no hours. What are the opening hours?",
      why: "Hours can only come from your facts — without them the section is left out of the draft.",
      field: "facts",
      fix: { label: "Remove Opening hours", apply: (x) => ({ ...x, features: x.features.filter((f) => f !== "hours") }) },
    });
  }
  if (r.pages.includes("contact") && !r.features.includes("contact-form") && !hasContactText(givenText)) {
    out.push({
      id: "contact-details",
      question: "The Contact page has no way for visitors to reach you. Add contact details, or add the inquiry form?",
      why: "A contact page with neither details nor a form leaves visitors stuck.",
      field: "facts",
      fix: { label: "Add the inquiry form", apply: (x) => ({ ...x, features: [...x.features, "contact-form"] }) },
    });
  }
  if (r.goal === "bookings" && !r.features.includes("contact-form")) {
    out.push({
      id: "bookings-form",
      question: "The goal is bookings, but there is no inquiry form for visitors to book through. Add it?",
      why: "Bookings need a way in — the inquiry form is how visitors request an appointment.",
      field: "features",
      fix: { label: "Add the inquiry form", apply: (x) => ({ ...x, features: [...x.features, "contact-form"] }) },
    });
  }
  if (r.goal === "showcase" && !r.pages.includes("portfolio") && !r.features.includes("gallery")) {
    out.push({
      id: "showcase-work",
      question: "The goal is to show work, but no portfolio or gallery is selected. Add one?",
      why: "A showcase site needs something to show.",
      field: "features",
      fix: { label: "Add the Portfolio page", apply: (x) => ({ ...x, pages: [...x.pages, "portfolio"] }) },
    });
  }
  if (r.goal === "sell" && !r.features.includes("store")) {
    out.push({
      id: "sell-store",
      question: "The goal is selling online, but the online store is not selected. Add it?",
      why: "Selling needs the catalog, cart and checkout — without the store the site is a brochure.",
      field: "features",
      fix: { label: "Add the online store", apply: (x) => ({ ...x, features: [...x.features, "store"], pages: x.pages.includes("shop") ? x.pages : [...x.pages, "shop"] }) },
    });
  }
  if ((r.goal === "sell" || r.features.includes("store")) && r.noPrices) {
    out.push({
      id: "sell-prices",
      question: "A store needs prices, but prices are turned off. Turn prices on so products can be listed?",
      why: "Products without prices cannot be bought — the store would ship empty.",
      field: "mustAvoid",
      fix: { label: "Allow prices", apply: (x) => ({ ...x, noPrices: false, mustAvoid: removeAvoidTerm(x.mustAvoid, /\bprices?\b/) }) },
    });
  }
  const avoidLower = r.mustAvoid.toLowerCase();
  if (r.features.includes("testimonials") && /\btestimonials?\b/.test(avoidLower)) {
    out.push({
      id: "avoid-testimonials",
      question: "You selected Testimonials but also asked to avoid them. Which should win?",
      why: "The draft cannot include a section you also told it to avoid — the avoid rule wins, so the section never appears.",
      field: "mustAvoid",
      fix: { label: "Remove 'testimonials' from Must avoid", apply: (x) => ({ ...x, mustAvoid: removeAvoidTerm(x.mustAvoid, /\btestimonials?\b/) }) },
    });
  }
  if (r.features.includes("hours") && /\b(hours|opening hours)\b/.test(avoidLower)) {
    out.push({
      id: "avoid-hours",
      question: "You selected Opening hours but also asked to avoid hours. Which should win?",
      why: "The draft cannot include a section you also told it to avoid — the avoid rule wins, so the section never appears.",
      field: "mustAvoid",
      fix: { label: "Remove hours from Must avoid", apply: (x) => ({ ...x, mustAvoid: removeAvoidTerm(x.mustAvoid, /\b(hours|opening hours)\b/) }) },
    });
  }
  if (!r.audience.trim()) {
    out.push({
      id: "audience-missing",
      question: "Who is the website for? The draft reads much better with a target customer in mind.",
      why: "Every section is written for the target customer — without one the copy stays generic.",
      field: "audience",
    });
  }
  return out;
}

/** The structured brief the model writes from. Every parameter is stated
 *  explicitly — including "not given" where it is missing, so the model
 *  omits that thing instead of inventing it. The person's words stay data. */
export function requestToMessage(r: WebsiteRequest): string {
  const goal = GOALS.find((g) => g.id === r.goal);
  const pages = r.layout === "multi"
    ? `Pages (one page each, keys exactly): home${r.pages.map((p) => `, ${p}`).join("")}`
    : `One single page with key "home", containing a section for each of: ${r.pages.map((p) => label(PAGE_OPTIONS, p)).join(", ") || "about, contact"}`;
  const pageRules = r.pages.map((p) => {
    const opt = PAGE_OPTIONS.find((o) => o.id === p);
    return opt ? `- The ${opt.label} page opens with a ${opt.section} section.` : "";
  }).filter(Boolean);
  const featureRules: string[] = [];
  if (r.features.includes("contact-form")) featureRules.push("- Contact form: the contact section holds an inquiry form; its body invites visitors to send a message in general words when no contact details were given.");
  if (r.features.includes("process")) featureRules.push("- How it works: a process section with exactly 3 or 4 steps, each a short title plus one sentence, all of similar length. If the heading states a number of steps, it must match the steps.");
  if (r.features.includes("gallery")) featureRules.push("- Photo gallery: a gallery section whose items each have a short title, one sentence of text, and an imageQuery — a short plain description of the photo needed (never a URL).");
  if (r.features.includes("hours")) featureRules.push("- Opening hours: an hours section listing the hours exactly as given in the facts, nothing more.");
  if (r.features.includes("testimonials")) featureRules.push("- Testimonials: a testimonials section with at least 3 short quotes, each with the name of the person who said it, using only quotes from the facts. If no quotes were given, omit the section entirely.");
  if (r.features.includes("cta")) featureRules.push("- Call-to-action band: a short band whose button is the main goal action.");
  if (r.features.includes("store")) featureRules.push("- Online store: the draft carries a store object with 4 to 8 real products in 2 to 4 collections. Every product has a name, one specific sentence of description, a price from the facts, a collection, and an imageQuery — a short plain description of the photo needed (never a URL). Give 1 or 2 variants (Size, Colour) where they fit a product; leave variants empty where they do not. One product is featured. The shop page opens with a shop section showing the products. Prices come only from the facts; in demo mode, illustrative prices are allowed. The store also needs a short announcement line, a shipping note and a returns note — from the facts when given, else plain generic words that promise nothing specific.");
  if (r.goal === "sell") featureRules.push("- The main goal is selling: the hero button leads to the shop, and the home page shows the featured product and a product grid near the top.");
  return [
    "WEBSITE BRIEF. Write the whole draft from this brief and nothing else. Every parameter below is stated explicitly; where it says 'not given', omit that thing rather than inventing it.",
    "",
    "## The business",
    `Business name (use exactly as written): ${r.name}`,
    `Industry: ${r.industry || "not given"}`,
    `What the business does: ${r.description}`,
    `Target customers: ${r.audience || "not given"}`,
    `Brand personality: ${r.personality.length > 0 ? r.personality.join(", ") : "not given — write in a plain, friendly voice"}`,
    `Main goal of the website: ${label(GOALS, r.goal)} — ${goal?.hint ?? ""}`,
    ...(r.sourceSite
      ? [
        "",
        `## Source website — read from ${r.sourceSite.url}, never edited`,
        r.sourceSite.summary,
        r.sourceSite.improvements.length
          ? `Improvements the owner approved from the read: ${r.sourceSite.improvements.join(" ")}`
          : "Improvements the owner approved from the read: none listed.",
        "Use only the facts above and the rest of this brief. Rewrite the copy in your own words — do not copy the site's text word for word. The new draft is a fresh site: never link to the source site, and never claim the source site was changed.",
      ]
      : []),
    "",
    "## Pages and sections",
    pages,
    ...pageRules,
    "- The home page opens with a hero section: its body is the main promise, its cta is the button label for the main goal.",
    "- Every section: a short title, one to three specific sentences of body, and 2 to 6 short items where it lists things (else an empty list).",
    "- Services and menu items: a short title, one sentence, and a price only when prices are allowed and given in the facts.",
    "",
    "## Features requested",
    r.features.length > 0 ? r.features.map((f) => `- ${label(FEATURE_OPTIONS, f)}`).join("\n") : "None.",
    ...featureRules,
    "",
    "## Facts — the ONLY source for contact details, hours, prices, and quotes",
    r.facts ? r.facts : "None given. Write no contact details, no opening hours, no prices, and no quotes anywhere.",
    refusesPrices(r)
      ? "Prices: NONE anywhere — not in services, not in a menu, not in any item."
      : "Prices: only those in the facts above; every other price is null.",
    r.mustInclude ? `Must include: ${r.mustInclude}` : "Must include: nothing extra.",
    r.mustAvoid ? `Must avoid: ${r.mustAvoid}` : "Must avoid: nothing extra.",
    r.references ? `Existing website or references (for context only, never quote or link them): ${r.references}` : "References: none.",
    "",
    "## Design",
    `Visual style: ${label(STYLE_OPTIONS, r.style)}`,
    `Main colour: ${r.accent === "auto" ? "let the generator choose" : label(COLOR_OPTIONS, r.accent)}`,
    `Layout: ${r.layout === "multi" ? "multi-page" : "one page"}`,
    `Spacing: ${r.density}`,
    "",
    "## Rules that always apply",
    "- Never invent prices, numbers, names, addresses, phone numbers, email addresses, links, opening hours, awards, guarantees, certifications, or testimonials.",
    "- If a heading states a number (\"three easy steps\", \"five services\"), the number must match what follows exactly.",
    "- seo.title is under 60 characters; seo.description is under 155 characters and names the business and what it offers.",
    r.demoMode
      ? "DEMO MODE: fictional illustrative business details are allowed, but never invent a real person's contact details, testimonials, awards, certifications, or guarantees. Use only app-approved stock imagery if any is supplied; never invent image URLs or credits. The preview must be visibly labeled as a demo. Honor all exclusions, especially 'no prices'."
      : "Demo mode: off — nothing fictional.",
  ].filter(Boolean).join("\n");
}

/** An older plain-text brief, as the guided request it stands for. */
export function requestFromBrief(name: string, brief: string): WebsiteRequest {
  const b = brief.toLowerCase();
  const pages = PAGE_OPTIONS.filter((p) => new RegExp(`\\b${p.id}\\b`).test(b)).map((p) => p.id);
  return { ...emptyRequest(), name, description: brief.slice(0, TEXT_LIMITS.description), facts: "", pages: pages.length ? pages : ["about", "services", "contact"],
    features: /inquir|enquir|contact form|form/.test(b) ? ["contact-form"] : [],
    mustAvoid: /no testimonials?/.test(b) ? "testimonials" : "" };
}

/** Words in "Must avoid" that contradict a selected feature. */
export const FEATURE_AVOID_PATTERNS: Record<string, RegExp> = {
  testimonials: /\b(testimonials?|reviews?|quotes?)\b/i,
  hours: /\b(opening hours|hours)\b/i,
  gallery: /\b(gallery|galleries|photos?|photo gallery)\b/i,
  process: /\b(process|steps|how it works)\b/i,
  cta: /\b(call[- ]to[- ]action|cta)\b/i,
  "contact-form": /\b(contact form|inquiry form|enquiry form|forms?)\b/i,
  store: /\b(store|shop|products?|cart|checkout)\b/i,
};
const avoidTerms = (s: string) => s.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean);

/** Features that are selected while "Must avoid" names them. */
export function findContradictions(r: Pick<WebsiteRequest, "features" | "mustAvoid">): string[] {
  const terms = avoidTerms(r.mustAvoid);
  return r.features.filter((f) => FEATURE_AVOID_PATTERNS[f] && terms.some((t) => FEATURE_AVOID_PATTERNS[f]!.test(t)));
}

/** Resolves a contradiction at once, both ways: the side the person just changed wins.
 *  "features": they ticked a feature, so matching avoid terms are removed.
 *  "avoid": they typed an avoid term, so the matching features are unticked. */
export function reconcile<T extends Pick<WebsiteRequest, "features" | "mustAvoid">>(r: T, changed: "features" | "avoid"): { request: T; notes: string[] } {
  const clash = findContradictions(r);
  if (!clash.length) return { request: r, notes: [] };
  const notes: string[] = [];
  if (changed === "features") {
    const kept = avoidTerms(r.mustAvoid).filter((t) => !clash.some((f) => FEATURE_AVOID_PATTERNS[f]!.test(t)));
    notes.push(`Removed ${clash.join(", ")} from Must avoid because you selected ${clash.length > 1 ? "them" : "it"}.`);
    return { request: { ...r, mustAvoid: kept.join(", ") }, notes };
  }
  notes.push(`Unselected ${clash.join(", ")} because Must avoid names ${clash.length > 1 ? "them" : "it"}.`);
  return { request: { ...r, features: r.features.filter((f) => !clash.includes(f)) }, notes };
}
