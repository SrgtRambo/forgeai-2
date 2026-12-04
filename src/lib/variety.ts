// Visual variety: generated sites must stop looking like the same site
// with different words. A generation picks ONE visual direction —
// preset, hero style, composition, layout and the section variants it
// presents with — deterministically from a per-generation seed, so the
// same brief can produce recognisably different good sites, while one
// draft always rebuilds the same way (the seed is stored on the plan).
// Directions vary inside the Forge house system (warm paper ground,
// one signal colour, one primary action): they differ in palette,
// type, radius, density, texture, hero shape and presentation — never
// by inventing CSS or a second accent.
import type { SitePlan } from "./site-plan";

export interface VisualDirection {
  id: string;
  label: string;
  /** backend design preset id. */
  preset: string;
  /** hero variant id (backend/src/site/sections/hero.js). */
  hero: "centered" | "split-image" | "full-bleed" | "editorial";
  composition: "editorial" | "showcase";
  layout: "editorial" | "split" | "gallery" | "grid";
  /** Section variants this direction presents with. */
  servicesVariant: "numbered-list" | "alternating-rows";
  galleryVariant: "masonry" | "grid" | "carousel";
  testimonialsVariant: "quote-large" | "carousel";
  processVariant: "steps-horizontal" | "steps-vertical" | "steps-stacked";
  /** Prompt text: the model writes copy that fits the direction. */
  blurb: string;
}

export const VISUAL_DIRECTIONS: VisualDirection[] = [
  {
    id: "editorial", label: "Editorial",
    preset: "paper-editorial", hero: "editorial", composition: "editorial", layout: "editorial",
    servicesVariant: "numbered-list", galleryVariant: "masonry", testimonialsVariant: "quote-large", processVariant: "steps-vertical",
    blurb: "Editorial direction: a print-magazine page — big serif headlines, generous white space, numbered sections, photos large and few. Copy is measured and specific; let the type do the talking.",
  },
  {
    id: "market", label: "Market stall",
    preset: "market-pop", hero: "split-image", composition: "editorial", layout: "split",
    servicesVariant: "alternating-rows", galleryVariant: "grid", testimonialsVariant: "carousel", processVariant: "steps-horizontal",
    blurb: "Market-stall direction: warm, busy and welcoming — rounded shapes, a strong terracotta signal, products and photos front and centre. Copy is short, friendly and concrete.",
  },
  {
    id: "minimal", label: "Minimal",
    preset: "clean-studio", hero: "centered", composition: "editorial", layout: "editorial",
    servicesVariant: "numbered-list", galleryVariant: "grid", testimonialsVariant: "quote-large", processVariant: "steps-stacked",
    blurb: "Minimal direction: quiet and precise — lots of air, hairline rules, one idea per viewport, small mono labels. Copy is short and exact; nothing decorative.",
  },
  {
    id: "calm", label: "Calm sage",
    preset: "sage-calm", hero: "split-image", composition: "editorial", layout: "split",
    servicesVariant: "alternating-rows", galleryVariant: "masonry", testimonialsVariant: "quote-large", processVariant: "steps-vertical",
    blurb: "Calm direction: soft sage paper, gentle rhythm, rounded corners, photos that breathe. Copy is reassuring and plain, written for someone deciding slowly.",
  },
  {
    id: "bold", label: "Bold shop",
    preset: "bone-studio", hero: "full-bleed", composition: "showcase", layout: "gallery",
    servicesVariant: "numbered-list", galleryVariant: "carousel", testimonialsVariant: "carousel", processVariant: "steps-horizontal",
    blurb: "Bold direction: a full-bleed photo hero with the promise over it, work and photos leading, short punchy headings. Copy is direct — one promise, then proof.",
  },
  {
    id: "playful", label: "Playful",
    preset: "warm-local", hero: "centered", composition: "showcase", layout: "grid",
    servicesVariant: "alternating-rows", galleryVariant: "carousel", testimonialsVariant: "carousel", processVariant: "steps-stacked",
    blurb: "Playful direction: warm cream, round shapes, expressive motion, photos in a scrolling carousel. Copy is lively and concrete, with a light touch — never silly.",
  },
];

// Directions that fit a business type first; the seed picks within the
// fit, so two bakeries can still differ, but a funeral home never gets
// "playful" and a gym never gets "calm sage" as its only option.
const FIT: Record<string, string[]> = {
  restaurant: ["editorial", "market", "calm", "playful"],
  retail: ["market", "bold", "minimal", "editorial"],
  fitness: ["bold", "market", "minimal"],
  creative: ["editorial", "bold", "playful", "minimal"],
  health: ["calm", "minimal", "editorial"],
  professional: ["minimal", "editorial", "calm"],
  tech: ["minimal", "bold", "editorial"],
  service: ["editorial", "market", "minimal", "calm", "bold", "playful"],
};
const STYLE_FIT: Record<string, string[]> = {
  bold: ["bold", "market", "playful"],
  elegant: ["editorial", "minimal", "calm"],
  warm: ["market", "playful", "calm"],
  muted: ["calm", "minimal", "editorial"],
  clean: ["minimal", "editorial", "bold"],
};

function hashSeed(seed: number): number {
  let h = (seed | 0) || 1;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Deterministic direction pick: same seed + business + style always
 *  picks the same direction; a different seed usually picks another. */
export function pickDirection(seed: number, businessType: string, style: string): VisualDirection {
  const fit = FIT[businessType] ?? FIT.service!;
  const styleFit = STYLE_FIT[style] ?? [];
  const pool = fit.filter((id) => styleFit.length === 0 || styleFit.includes(id));
  const ids = pool.length ? pool : fit;
  const dir = VISUAL_DIRECTIONS.find((d) => d.id === ids[hashSeed(seed) % ids.length]!)!;
  return dir;
}

/** A fresh per-generation seed: 0-999, from crypto randomness when
 *  available. Stored on the plan, so the draft rebuilds identically. */
export function randomVariationSeed(): number {
  try {
    const buf = new Uint32Array(1);
    globalThis.crypto?.getRandomValues(buf);
    return Number(buf[0]! % 1000);
  } catch {
    return Math.floor(Math.random() * 1000);
  }
}

/** The fingerprint of a built site's look: direction, hero, composition,
 *  palette, section types in order, and the variant of each section.
 *  Two sites with the same fingerprint are twins — the gate fails a
 *  generation whose fingerprint matches a recent one. */
export interface SiteFingerprint {
  key: string;
  parts: Record<string, string>;
}
export function planFingerprint(plan: SitePlan): SiteFingerprint {
  const sections = plan.pages.flatMap((p) => p.sections);
  const parts: Record<string, string> = {
    direction: plan.variation?.directionId ?? "none",
    preset: plan.variation?.preset ?? "none",
    hero: plan.variation?.hero ?? "none",
    composition: plan.composition,
    accent: plan.accent,
    style: plan.style,
    sections: sections.map((s) => s.type).join(","),
  };
  // The section variants are chosen from the direction, so they are
  // derived here rather than stored on the plan. Market and calm share
  // a hero and a composition, but their variants differ (grid vs
  // masonry, carousel vs quote-large) — without these parts the
  // fingerprint called those two directions twins.
  const dir = plan.variation
    ? VISUAL_DIRECTIONS.find((d) => d.id === plan.variation!.directionId)
    : undefined;
  if (dir) {
    parts.services = dir.servicesVariant;
    parts.gallery = dir.galleryVariant;
    parts.testimonials = dir.testimonialsVariant;
    parts.process = dir.processVariant;
  }
  return { key: Object.values(parts).join("|"), parts };
}

/** Distinct when at least three fingerprint parts differ — a different
 *  direction alone is not enough, and a different accent alone is not
 *  variety at all. */
export function fingerprintsDistinct(a: SiteFingerprint, b: SiteFingerprint): { distinct: boolean; differing: string[] } {
  const differing = Object.keys(a.parts).filter((k) => a.parts[k] !== b.parts[k]);
  return { distinct: differing.length >= 3, differing };
}

/** Cross-generation memory (R9): the fingerprints of the drafts this
 *  isolate has shipped, per user, newest first, capped at 20. The
 *  scorer has no other memory of recent generations, so without this a
 *  twin of yesterday's site scores the same as a fresh one. In-memory
 *  only — the same limitation as the 429 cooldowns in
 *  forge-generate.server.ts — so a restart forgets it; that only ever
 *  weakens the check, it never blocks a generation. */
const RECENT_LIMIT = 20;
const recentByUser = new Map<string, SiteFingerprint[]>();
export function recordRecentFingerprint(userId: string, fp: SiteFingerprint): void {
  const list = recentByUser.get(userId) ?? [];
  list.unshift(fp);
  recentByUser.set(userId, list.slice(0, RECENT_LIMIT));
}
export function recentFingerprints(userId: string): SiteFingerprint[] {
  return [...(recentByUser.get(userId) ?? [])];
}
export function resetRecentFingerprints(): void {
  recentByUser.clear();
}
/** True when the fingerprint is distinct from every recent generation
 *  by this user — the re-roll loop and the gate both use this shape. */
export function isDistinctFromRecent(fp: SiteFingerprint, userId: string): boolean {
  return recentFingerprints(userId).every((r) => fingerprintsDistinct(fp, r).distinct);
}
