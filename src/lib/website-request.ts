// What a person asks for in the Website Builder's guided flow: their own words plus fixed choices.
export const GOALS = [
  { id: "leads", label: "Get enquiries", hint: "Visitors contact you or ask for a quote" },
  { id: "bookings", label: "Take bookings", hint: "Visitors book a visit, table or appointment" },
  { id: "showcase", label: "Show your work", hint: "A portfolio that wins new clients" },
  { id: "inform", label: "Inform customers", hint: "Services, hours and how to find you" },
  { id: "visit", label: "Bring people in", hint: "Footfall to a shop, studio or venue" },
] as const;

export const PAGE_OPTIONS = [
  { id: "about", label: "About", section: "about" },
  { id: "services", label: "Services", section: "services" },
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
}

export const emptyRequest = (): WebsiteRequest => ({
  name: "", industry: "", description: "", audience: "", personality: [], references: "",
  goal: "leads", pages: ["about", "services", "contact"], features: ["contact-form"], facts: "", noPrices: false,
  mustInclude: "", mustAvoid: "", style: "clean", accent: "auto", layout: "multi", density: "spacious", demoMode: false,
});

/** Local-only fictional answers for trying every Website Builder step. */
export const sampleWebsiteRequest = (): WebsiteRequest => ({
  ...emptyRequest(),
  name: "Northside Bike Works",
  industry: "Bicycle repair",
  description: "Same-day repairs and tune-ups for commuters and e-bike riders. Customers can request a repair appointment online.",
  audience: "Commuters and e-bike riders who need dependable repairs",
  personality: ["Friendly", "Professional"],
  goal: "bookings",
  pages: ["services", "contact"],
  features: ["contact-form", "process"],
  noPrices: true,
  mustInclude: "Explain how a customer can request a repair appointment.",
  mustAvoid: "prices, testimonials, invented contact details, unsupported awards",
  style: "bold",
  accent: "teal",
  layout: "multi",
  density: "spacious",
  demoMode: false,
});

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
  };
}

/** Everything the person typed, in one string: the only source a fact in the draft may come from. */
export const personText = (r: WebsiteRequest) =>
  [r.name, r.industry, r.description, r.audience, r.references, r.facts, r.mustInclude].join("\n");

/** Prices are refused when the box is ticked or the person's own words say so. */
export const refusesPrices = (r: WebsiteRequest) =>
  r.noPrices || /\bno prices?\b|without prices?|don'?t (show|list) prices?|no pricing/i.test([r.description, r.mustAvoid, r.mustInclude].join(" "));

export const refuses = (r: WebsiteRequest, word: RegExp) => word.test(r.mustAvoid) || new RegExp(`\\bno ${word.source}`, "i").test(r.description);

const label = <T extends { id: string; label: string }>(opts: readonly T[], id: string) => opts.find((o) => o.id === id)?.label ?? id;

/** The structured brief the model writes from. Each line is labelled; the person's words stay data. */
export function requestToMessage(r: WebsiteRequest): string {
  const pages = r.layout === "multi"
    ? `Pages (one page each, keys exactly): home${r.pages.map((p) => `, ${p}`).join("")}`
    : `One single page with key "home", containing a section for each of: ${r.pages.map((p) => label(PAGE_OPTIONS, p)).join(", ") || "about, contact"}`;
  return [
    `Business name: ${r.name}`,
    r.industry && `Industry: ${r.industry}`,
    r.description && `What the business does: ${r.description}`,
    r.audience && `Target customers: ${r.audience}`,
    r.personality.length > 0 && `Brand personality: ${r.personality.join(", ")}`,
    `Main goal of the website: ${label(GOALS, r.goal)} (${GOALS.find((g) => g.id === r.goal)?.hint ?? ""})`,
    pages,
    r.features.length > 0 && `Features: ${r.features.map((f) => label(FEATURE_OPTIONS, f)).join(", ")}`,
    r.facts ? `Facts to use exactly as written (the only contact details, hours, prices and quotes allowed): ${r.facts}` : "Facts: none given, so write no contact details, hours, prices, quotes or numbers about the business.",
    refusesPrices(r) && "Prices: none anywhere.",
    r.mustInclude && `Must include: ${r.mustInclude}`,
    r.mustAvoid && `Must avoid: ${r.mustAvoid}`,
    r.references && `Existing website or references (for context only, never quote or link them): ${r.references}`,
    `Visual style: ${label(STYLE_OPTIONS, r.style)}`,
    r.demoMode && "DEMO MODE: fictional illustrative business details are allowed, but never invent a real person's contact details, testimonials, awards, certifications, or guarantees. Use only app-approved stock imagery if any is supplied; never invent image URLs or credits. The preview must be visibly labeled as a demo. Honor all exclusions, especially 'no prices'.",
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
