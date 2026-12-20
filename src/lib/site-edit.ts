// Targeted edits to a saved Studio draft: one small patch op at a time.
// The model returns an op, the server merges it, and the scope guard proves
// the merge touched only what the op targeted — anything else is rejected
// and the saved draft is untouched. Pure: no network, no database.
import {
  ACCENTS, cleanPlan, cleanSection, STYLES,
  type Accent, type PlanSection, type SitePlan, type SiteStyle,
} from "./site-plan";
import { cleanSiteDesign, SITE_DESIGN_CHOICES, type SiteDesignPlan } from "./site-design";

export type PlanEditOp =
  | { op: "replace-section"; pageKey: string; sectionIndex: number; section: PlanSection }
  | { op: "add-section"; pageKey: string; sectionIndex: number | null; section: PlanSection }
  | { op: "remove-section"; pageKey: string; sectionIndex: number }
  | { op: "edit-copy"; pageKey: string; sectionIndex: number; fields: EditCopyFields }
  | { op: "set-design"; design?: Partial<SiteDesignPlan>; accent?: Accent; style?: SiteStyle; density?: "spacious" | "compact" };

export interface EditCopyFields {
  title?: string;
  body?: string;
  cta?: string | null;
  items?: PlanSection["items"];
}

const SECTION_OPS = ["replace-section", "add-section", "remove-section", "edit-copy"] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const cleanKey = (v: unknown): string | null =>
  typeof v === "string" ? v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || null : null;
const cleanText = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max) : null;

/** A model answer cut down to one valid patch op, or null when it is not one.
 *  Unknown fields are dropped; an op that names nothing to change is not an op. */
export function cleanPlanEdit(raw: unknown): PlanEditOp | null {
  if (!isRecord(raw)) return null;
  const kind = raw.op;
  if (kind === "set-design") {
    const designRaw = isRecord(raw.design) ? raw.design : {};
    const design: Partial<SiteDesignPlan> = {};
    for (const key of Object.keys(SITE_DESIGN_CHOICES) as Array<keyof typeof SITE_DESIGN_CHOICES>) {
      const value = designRaw[key];
      if (typeof value === "string" && (SITE_DESIGN_CHOICES[key] as readonly string[]).includes(value)) {
        (design as Record<string, string>)[key] = value;
      }
    }
    const accent = typeof raw.accent === "string" && (ACCENTS as readonly string[]).includes(raw.accent)
      ? (raw.accent as Accent) : undefined;
    const style = typeof raw.style === "string" && (STYLES as readonly string[]).includes(raw.style)
      ? (raw.style as SiteStyle) : undefined;
    const density = raw.density === "spacious" || raw.density === "compact" ? raw.density : undefined;
    if (!Object.keys(design).length && !accent && !style && !density) return null;
    return { op: "set-design", ...(Object.keys(design).length ? { design } : {}), ...(accent ? { accent } : {}), ...(style ? { style } : {}), ...(density ? { density } : {}) };
  }
  if (!(SECTION_OPS as readonly string[]).includes(kind as string)) return null;
  const pageKey = cleanKey(raw.pageKey);
  if (!pageKey) return null;
  if (kind === "remove-section") {
    return isInt(raw.sectionIndex) ? { op: "remove-section", pageKey, sectionIndex: raw.sectionIndex } : null;
  }
  if (kind === "add-section") {
    const section = cleanSection(raw.section);
    if (!section) return null;
    const index = raw.sectionIndex === null || raw.sectionIndex === undefined ? null : isInt(raw.sectionIndex) ? raw.sectionIndex : null;
    // A non-integer index is a malformed op, not an append.
    if (raw.sectionIndex !== null && raw.sectionIndex !== undefined && !isInt(raw.sectionIndex)) return null;
    return { op: "add-section", pageKey, sectionIndex: index, section };
  }
  if (kind === "replace-section") {
    const section = cleanSection(raw.section);
    return section && isInt(raw.sectionIndex)
      ? { op: "replace-section", pageKey, sectionIndex: raw.sectionIndex, section }
      : null;
  }
  // edit-copy: at least one field, each a string (or null for cta, an array for items).
  if (!isRecord(raw.fields) || !isInt(raw.sectionIndex)) return null;
  const fields: EditCopyFields = {};
  const title = cleanText(raw.fields.title, 120);
  const body = cleanText(raw.fields.body, 700);
  if (title !== null) fields.title = title;
  if (body !== null) fields.body = body;
  if (raw.fields.cta === null) fields.cta = null;
  else {
    const cta = cleanText(raw.fields.cta, 60);
    if (cta !== null) fields.cta = cta;
  }
  if (Array.isArray(raw.fields.items)) fields.items = raw.fields.items.filter(isRecord) as unknown as PlanSection["items"];
  if (!Object.keys(fields).length) return null;
  return { op: "edit-copy", pageKey, sectionIndex: raw.sectionIndex, fields };
}

const clonePlan = (plan: SitePlan): SitePlan => JSON.parse(JSON.stringify(plan)) as SitePlan;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Merges one op into a copy of the plan and cleans the result, or null when
 *  the op cannot apply (unknown page, index out of range, a section that
 *  does not clean, a page left with no sections). Never mutates the input. */
// The same test checkPlan uses to keep a section: a heading, body or item.
const hasCopy = (s: PlanSection): boolean => Boolean(s.title || s.body || s.items.length);

export function applyPlanEdit(plan: SitePlan, op: PlanEditOp): SitePlan | null {
  const next = clonePlan(plan);
  if (op.op === "set-design") {
    if (op.design) next.design = cleanSiteDesign({ ...next.design, ...op.design }, next.request);
    if (op.accent) next.accent = op.accent;
    if (op.style) next.style = op.style;
    if (op.density) next.density = op.density;
    return cleanPlan(next);
  }
  const page = next.pages.find((p) => p.key === op.pageKey);
  if (!page) return null;
  // A section with no heading, body or items is dropped by the checker
  // (checkPlan), so an edit that would leave one is refused here: the
  // model gets its one feedback retry, and no empty section is reported.
  if (op.op === "replace-section") {
    if (op.sectionIndex >= page.sections.length) return null;
    if (!hasCopy(op.section)) return null;
    page.sections[op.sectionIndex] = op.section;
  } else if (op.op === "add-section") {
    if (page.sections.length >= 10) return null;
    const at = op.sectionIndex === null ? page.sections.length : op.sectionIndex;
    if (at > page.sections.length) return null;
    if (!hasCopy(op.section)) return null;
    page.sections.splice(at, 0, op.section);
  } else if (op.op === "remove-section") {
    if (op.sectionIndex >= page.sections.length) return null;
    page.sections.splice(op.sectionIndex, 1);
  } else {
    if (op.sectionIndex >= page.sections.length) return null;
    const merged = cleanSection({ ...page.sections[op.sectionIndex], ...op.fields });
    if (!merged || !hasCopy(merged)) return null;
    page.sections[op.sectionIndex] = merged;
  }
  return cleanPlan(next);
}

// ── Diff ────────────────────────────────────────────────────────────────
// Paths name what changed, in words the owner can read: pages.home.sections[0].title,
// design.motion, accent. The derived flat `sections` list and the stored
// request/warnings are never compared — they follow the pages, they are not edits.

function diffValue(before: unknown, after: unknown, path: string, out: string[]): void {
  if (same(before, after)) return;
  if (isRecord(before) && isRecord(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      diffValue(before[key], after[key], path ? `${path}.${key}` : key, out);
    }
    return;
  }
  out.push(path);
}

function diffSections(before: PlanSection[], after: PlanSection[], base: string, out: string[]): void {
  if (before.length !== after.length) {
    out.push(base);
    return;
  }
  before.forEach((s, i) => {
    const a = after[i]!;
    const p = `${base}[${i}]`;
    if (s.type !== a.type) out.push(`${p}.type`);
    if (s.title !== a.title) out.push(`${p}.title`);
    if (s.body !== a.body) out.push(`${p}.body`);
    if (s.cta !== a.cta) out.push(`${p}.cta`);
    if (s.imageQuery !== a.imageQuery) out.push(`${p}.imageQuery`);
    if (!same(s.items, a.items)) out.push(`${p}.items`);
  });
}

/** Leaf paths that differ between two plans, in page order. */
export function changedPaths(before: SitePlan, after: SitePlan): string[] {
  const out: string[] = [];
  for (const key of ["businessName", "tagline", "accent", "style", "density", "composition", "demoMode", "contactForm"] as const) {
    if (!same(before[key], after[key])) out.push(key);
  }
  diffValue(before.seo, after.seo, "seo", out);
  diffValue(before.design, after.design, "design", out);
  const afterByKey = new Map(after.pages.map((p) => [p.key, p]));
  const beforeKeys = new Set(before.pages.map((p) => p.key));
  for (const page of before.pages) {
    const other = afterByKey.get(page.key);
    if (!other) {
      out.push(`pages.${page.key}`);
      continue;
    }
    if (page.label !== other.label) out.push(`pages.${page.key}.label`);
    diffSections(page.sections, other.sections, `pages.${page.key}.sections`, out);
  }
  for (const page of after.pages) {
    if (!beforeKeys.has(page.key)) out.push(`pages.${page.key}`);
  }
  return out;
}

// ── Scope guard ─────────────────────────────────────────────────────────
// The guard is structural, not path-prefix matching: an add or remove shifts
// every later section index, so a path diff alone cannot tell a clean insert
// from a rewrite. Instead the untouched parts must be byte-identical.

const TOP_KEYS = ["businessName", "tagline", "accent", "style", "density", "composition", "demoMode", "contactForm", "seo"] as const;

/** True only when the merged plan differs from the original exactly where
 *  the op says it may: its one target section (or the design fields it
 *  named), and nothing else. A removed last section that deletes a whole
 *  page fails here, as does any change outside the target. */
export function isEditInScope(op: PlanEditOp, before: SitePlan, after: SitePlan): boolean {
  if (op.op === "set-design") {
    if (!same(before.pages, after.pages)) return false;
    for (const key of TOP_KEYS) {
      if (key === "accent" || key === "style" || key === "density") {
        const named = op[key] !== undefined;
        if (!named && !same(before[key], after[key])) return false;
      } else if (!same(before[key], after[key])) return false;
    }
    for (const key of Object.keys(SITE_DESIGN_CHOICES) as Array<keyof SiteDesignPlan>) {
      const named = op.design !== undefined && key in op.design;
      if (!named && !same(before.design[key], after.design[key])) return false;
    }
    return true;
  }
  for (const key of TOP_KEYS) if (!same(before[key], after[key])) return false;
  if (!same(before.design, after.design)) return false;
  const beforePage = before.pages.find((p) => p.key === op.pageKey);
  const afterPage = after.pages.find((p) => p.key === op.pageKey);
  if (!beforePage || !afterPage) return false;
  if (before.pages.length !== after.pages.length) return false;
  for (const page of before.pages) {
    if (page.key === op.pageKey) continue;
    if (!same(page, after.pages.find((p) => p.key === page.key))) return false;
  }
  if (beforePage.label !== afterPage.label) return false;
  const b = beforePage.sections;
  const a = afterPage.sections;
  if (op.op === "add-section") {
    if (a.length !== b.length + 1) return false;
    const at = op.sectionIndex ?? b.length;
    return same([...a.slice(0, at), ...a.slice(at + 1)], b);
  }
  if (op.op === "remove-section") {
    if (a.length !== b.length - 1) return false;
    return same([...b.slice(0, op.sectionIndex), ...b.slice(op.sectionIndex + 1)], a);
  }
  if (a.length !== b.length) return false;
  return b.every((s, i) => i === op.sectionIndex || same(s, a[i]));
}

// ── Plain-language summary ──────────────────────────────────────────────

const DESIGN_LABELS: Record<string, string> = {
  motion: "motion", palette: "colour palette", typography: "typeface", spacing: "spacing",
  layout: "layout", hierarchy: "page order", imagery: "imagery", primaryAction: "main button action", audience: "audience",
};

function sectionChange(before: SitePlan, after: SitePlan): string[] {
  const out: string[] = [];
  const afterByKey = new Map(after.pages.map((p) => [p.key, p]));
  const beforeKeys = new Set(before.pages.map((p) => p.key));
  for (const page of before.pages) {
    const other = afterByKey.get(page.key);
    if (!other) {
      out.push(`Removed the ${page.label} page`);
      continue;
    }
    const b = page.sections;
    const a = other.sections;
    if (b.length === a.length) {
      b.forEach((s, i) => {
        if (!same(s, a[i])) out.push(`Updated the ${a[i]!.type} section on ${other.label}`);
      });
      continue;
    }
    // Added or removed sections: match by content, report the rest.
    const restA = [...a];
    const removed: PlanSection[] = [];
    for (const s of b) {
      const i = restA.findIndex((x) => same(x, s));
      if (i >= 0) restA.splice(i, 1);
      else removed.push(s);
    }
    for (const s of removed) out.push(`Removed the ${s.type} section from ${other.label}`);
    for (const s of restA) out.push(`Added a ${s.type} section to ${other.label}`);
  }
  for (const page of after.pages) {
    if (!beforeKeys.has(page.key)) out.push(`Added the ${page.label} page`);
  }
  return out;
}

/** What actually changed, in the owner's words — derived from the final
 *  plan, never from what the model claimed it did, so a section the
 *  checks dropped is never reported as added. */
export function summarizeChanges(before: SitePlan, after: SitePlan): string[] {
  const out = sectionChange(before, after);
  if (before.accent !== after.accent) out.push(`Changed the accent colour to ${after.accent}`);
  if (before.style !== after.style) out.push(`Changed the style to ${after.style}`);
  if (before.density !== after.density) out.push(`Changed the spacing to ${after.density}`);
  for (const key of Object.keys(SITE_DESIGN_CHOICES) as Array<keyof SiteDesignPlan>) {
    if (!same(before.design[key], after.design[key])) {
      out.push(`Changed ${DESIGN_LABELS[key] ?? key} to ${after.design[key]}`);
    }
  }
  if (before.seo.title !== after.seo.title) out.push("Updated the search title");
  if (before.seo.description !== after.seo.description) out.push("Updated the search description");
  return out;
}
