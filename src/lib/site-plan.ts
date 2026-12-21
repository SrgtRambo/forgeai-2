// The fixed shape of a generated site plan. The model's answer is parsed as data and cut down to this shape;
// nothing it writes is ever run or rendered as markup.
import { cleanImage, type PlanImage } from "./site-images";
import { cleanStore, type StorePlan } from "./store";
import { cleanRequest, type WebsiteRequest } from "./website-request";
import {
  cleanSiteDesign, defaultComposition, type SiteComposition, type SiteDesignPlan,
} from "./site-design";

export const SECTION_TYPES = ["hero", "about", "services", "menu", "portfolio", "process", "hours", "gallery", "testimonials", "faq", "contact", "cta", "shop", "pricing", "team"] as const;
export const ACCENTS = ["amber", "blue", "green", "rose", "violet", "slate", "sage", "sand", "teal"] as const;
export const STYLES = ["clean", "warm", "bold", "elegant", "muted"] as const;
export type SectionType = (typeof SECTION_TYPES)[number];
export type Accent = (typeof ACCENTS)[number];
export type SiteStyle = (typeof STYLES)[number];
export interface PlanItem { title: string; text: string; price: string | null; /** Plain description of the photo this item needs; never a URL. */ imageQuery: string | null; /** Real photo with credit, or site-specific art; set only by the server. */ image?: PlanImage | null }
export interface PlanSection { type: SectionType; title: string; body: string; items: PlanItem[]; cta: string | null; /** Plain description of the photo this section needs; never a URL. */ imageQuery: string | null; image?: PlanImage | null }
export interface PlanPage { key: string; label: string; sections: PlanSection[] }
/** The seeded visual direction this draft was generated with: stored on
 *  the plan so the converter, the preview and any rebuild agree on the
 *  look, and so two drafts from the same brief can be told apart. */
export interface PlanVariation {
  seed: number;
  directionId: string;
  preset: string;
  hero: string;
}
export interface SitePlan {
  businessName: string;
  tagline: string;
  accent: Accent;
  style: SiteStyle;
  density: "spacious" | "compact";
  /** Safe visual choices; older saved drafts receive deterministic local defaults. */
  design: SiteDesignPlan;
  /** The selected locally composed candidate. */
  composition: SiteComposition;
  /** Seeded visual direction (variety): absent on drafts saved before it existed. */
  variation?: PlanVariation | null;
  /** Online store (catalog, collections, products) when the site sells. */
  store?: StorePlan | null;
  /** Carried with the saved/exported data so fictional demo content stays labeled. */
  demoMode: boolean;
  contactForm: boolean;
  seo: { title: string; description: string };
  pages: PlanPage[];
  /** Every section of every page, in order; kept for the projects list, dashboard and audit. */
  sections: PlanSection[];
  /** What the person asked for in the guided flow, so a saved draft reopens with its requirements. */
  request: WebsiteRequest | null;
  /** Requirements the checks could not meet, shown beside the preview. */
  warnings: string[];
  /** True when the brief was too thin for a custom draft: a generic starting draft that needs editing. */
  genericDraft?: boolean;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);

function cleanSections(raw: unknown): PlanSection[] {
  const out: PlanSection[] = [];
  for (const s of Array.isArray(raw) ? raw.slice(0, 10) : []) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const type = SECTION_TYPES.find((t) => t === o.type);
    if (!type) continue;
    const items: PlanItem[] = (Array.isArray(o.items) ? o.items.slice(0, 8) : [])
      .filter((i): i is Record<string, unknown> => !!i && typeof i === "object")
      .map((i) => ({ title: str(i.title, 120), text: str(i.text, 320), price: str(i.price, 40) || null, imageQuery: str(i.imageQuery, 120) || null, image: cleanImage(i.image) }))
      // An item that carries only an imageQuery is still real content — a
      // gallery photo. The brief tells the model gallery items carry an
      // imageQuery, so dropping those items here emptied gallery sections
      // and pushed otherwise valid drafts into the "no copy" check.
      .filter((i) => i.title || i.text || i.imageQuery);
    out.push({ type, title: str(o.title, 120), body: str(o.body, 700), items, cta: str(o.cta, 60) || null, imageQuery: str(o.imageQuery, 120) || null, image: cleanImage(o.image) });
  }
  return out;
}

/** One section through the same cleaning a full draft gets, or null when it is not a section at all. */
export function cleanSection(raw: unknown): PlanSection | null {
  return cleanSections([raw])[0] ?? null;
}

export function cleanPlan(raw: unknown): SitePlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  let pages: PlanPage[] = [];
  if (Array.isArray(r.pages)) {
    const seen = new Set<string>();
    for (const p of r.pages.slice(0, 8)) {
      if (!p || typeof p !== "object") continue;
      const o = p as Record<string, unknown>;
      const label = str(o.label, 30);
      let key = slug(str(o.key, 30) || label);
      if (!key || seen.has(key)) key = `${key || "page"}-${seen.size + 1}`;
      const sections = cleanSections(o.sections);
      if (sections.length === 0) continue;
      seen.add(key);
      pages.push({ key, label: label || key.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase()), sections });
    }
  }
  if (pages.length === 0) {
    const legacy = cleanSections(r.sections);
    if (legacy.length) pages = [{ key: "home", label: "Home", sections: legacy }];
  }
  const businessName = str(r.businessName, 120);
  if (!businessName || pages.length === 0) return null;
  const seoRaw = (r.seo && typeof r.seo === "object" ? r.seo : {}) as Record<string, unknown>;
  const tagline = str(r.tagline, 200);
  const request = cleanRequest(r.request);
  const style = STYLES.find((s) => s === r.style) ?? "clean";
  const accent = ACCENTS.find((a) => a === r.accent) ?? "slate";
  const density = r.density === "compact" ? "compact" : "spacious";
  const design = cleanSiteDesign(r.design, request ?? {
    name: businessName, industry: "", description: "", audience: "", personality: [], references: "",
    goal: "leads", pages: [], features: [], facts: "", noPrices: false, mustInclude: "", mustAvoid: "",
    style, accent, layout: "multi", density, demoMode: false,
  });
  const hasPortfolio = pages.some((p) => p.sections.some((s) => s.type === "portfolio" || s.type === "gallery"));
  const variationRaw = r.variation && typeof r.variation === "object" ? (r.variation as Record<string, unknown>) : null;
  const variation: PlanVariation | null = variationRaw
    ? {
        seed: typeof variationRaw.seed === "number" && Number.isFinite(variationRaw.seed) ? Math.trunc(variationRaw.seed) : 0,
        directionId: str(variationRaw.directionId, 40),
        preset: str(variationRaw.preset, 40),
        hero: str(variationRaw.hero, 40),
      }
    : null;
  return {
    businessName,
    tagline,
    accent,
    style,
    density,
    design,
    composition: r.composition === "showcase" || r.composition === "editorial"
      ? r.composition
      : defaultComposition(design, hasPortfolio),
    variation,
    store: cleanStore(r.store),
    demoMode: r.demoMode === true || request?.demoMode === true,
    contactForm: r.contactForm === true,
    seo: { title: str(seoRaw.title, 70) || `${businessName}${tagline ? ` — ${tagline}` : ""}`.slice(0, 70), description: str(seoRaw.description, 170) || tagline },
    pages,
    sections: pages.flatMap((p) => p.sections),
    request,
    genericDraft: r.genericDraft === true,
    warnings: (Array.isArray(r.warnings) ? r.warnings : []).map((w) => str(w, 200)).filter(Boolean).slice(0, 12),
  };
}

export function parsePlan(text: string, requestOverride?: WebsiteRequest): SitePlan | null {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(a, b + 1));
    const compatible = requestOverride && parsed && typeof parsed === "object"
      ? { ...(parsed as Record<string, unknown>), request: requestOverride }
      : parsed;
    return cleanPlan(compatible);
  } catch { return null; }
}
