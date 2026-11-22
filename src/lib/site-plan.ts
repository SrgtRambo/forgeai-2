// The fixed shape of a generated site plan. The model's answer is parsed as data and cut down to this shape;
// nothing it writes is ever run or rendered as markup.
export const SECTION_TYPES = ["hero", "about", "services", "menu", "hours", "gallery", "testimonials", "faq", "contact", "cta"] as const;
export const ACCENTS = ["amber", "blue", "green", "rose", "violet", "slate"] as const;
export type SectionType = (typeof SECTION_TYPES)[number];
export type Accent = (typeof ACCENTS)[number];
export interface PlanItem { title: string; text: string; price: string | null }
export interface PlanSection { type: SectionType; title: string; body: string; items: PlanItem[]; cta: string | null }
export interface SitePlan { businessName: string; tagline: string; accent: Accent; sections: PlanSection[] }

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/<[^>]*>/g, "").trim().slice(0, max) : "");

export function cleanPlan(raw: unknown): SitePlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const sectionsRaw = Array.isArray(r.sections) ? r.sections.slice(0, 12) : [];
  const sections: PlanSection[] = [];
  for (const s of sectionsRaw) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const type = SECTION_TYPES.find((t) => t === o.type);
    if (!type) continue;
    const items: PlanItem[] = (Array.isArray(o.items) ? o.items.slice(0, 8) : [])
      .filter((i): i is Record<string, unknown> => !!i && typeof i === "object")
      .map((i) => ({ title: str(i.title, 120), text: str(i.text, 300), price: str(i.price, 40) || null }))
      .filter((i) => i.title || i.text);
    sections.push({ type, title: str(o.title, 120), body: str(o.body, 600), items, cta: str(o.cta, 60) || null });
  }
  const businessName = str(r.businessName, 120);
  if (!businessName || sections.length === 0) return null;
  const accent = ACCENTS.find((a) => a === r.accent) ?? "slate";
  return { businessName, tagline: str(r.tagline, 200), accent, sections };
}

export function parsePlan(text: string): SitePlan | null {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return cleanPlan(JSON.parse(text.slice(a, b + 1))); } catch { return null; }
}
