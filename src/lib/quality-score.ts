// Generation quality rubric: a pure, deterministic scorer shared by the
// server (best-of-N) and the eval harness. It scores a candidate draft
// (SitePlan) against the brief (WebsiteRequest) and, where a built site is
// available, the built HTML files too.
//
// Score is 0–100, normalised over the checks that apply to this draft.
// Every check carries its own weight and a short detail string so
// a failure names the exact problem. The images check always applies:
// a draft with no real photo fails it — no generated site ships
// photo-less.
import { auditBuiltFiles } from "../../backend/src/site/cta-targets.js";
import { pickMotionEffects } from "./motion";
import { photoTitleMatchesStrict } from "./site-images";
import {
  containsPhrase, isInventedEmail, isInventedPhone, isInventedPrice, QUOTE_ATTRIBUTION, sourceContacts,
} from "./site-validate";
import { countMismatch, photoRequirementIssue } from "./site-validate";
import { COLOR_OPTIONS, PAGE_OPTIONS, personText, refusesPrices, type WebsiteRequest } from "./website-request";
import { fingerprintsDistinct, planFingerprint, type SiteFingerprint } from "./variety";
import type { PlanSection, SitePlan } from "./site-plan";

/** A draft at or above this score is good enough to ship without sampling another provider. */
export const BEST_OF_N_ACCEPT_SCORE = 90;
/** Total candidate drafts the server will sample for one generation, across all providers. */
export const BEST_OF_N_MAX_CANDIDATES = 3;
/** Minimum score a known-good eval fixture must clear. */
export const QUALITY_MINIMUM = 90;

export interface QualityCheck {
  id: string;
  label: string;
  passed: boolean;
  weight: number;
  detail: string;
}

export interface QualityScore {
  score: number;
  checks: QualityCheck[];
  applicableWeight: number;
  passedWeight: number;
}

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const URL_RE = /\b(https?:\/\/|www\.)\S+/gi;
const MONEY = /([$€£¥]\s?\d[\d,.]*|\d[\d,.]*\s?(mxn|usd|eur|gbp|pesos|dollars|euros)\b)/gi;
const CLAIMS = /\b(award[- ]winning|number one|#1|no\.? ?1|best in (town|the city|the area|class)|world[- ]class|5[- ]star|five[- ]star|guarantee[ds]?|certified|licensed|insured|trusted by \d|\d+\+? (years|clients|customers|projects|weddings|happy))/i;
const FILLER = /\b(welcome to our website|we are passionate about|one[- ]stop shop|cutting[- ]edge|look no further|unlock your|elevate your|in today'?s fast[- ]paced|seamless|empower|supercharge|ecosystem|journey|delight|robust|revolutionary|game[- ]changing|next[- ]gen|unleash|effortless|all[- ]in[- ]one)/i;
const PLACEHOLDER = /placeholder|dummyimage|placehold\.co|lorem/i;

const ACTION_BY_GOAL: Record<string, string> = {
  leads: "contact",
  bookings: "book",
  showcase: "view_work",
  visit: "visit",
  inform: "learn_more",
  sell: "shop",
};

function hexLuminance(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const channels = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/** WCAG contrast ratio between two hex colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const la = hexLuminance(a), lb = hexLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The plan's accent colour against white, the pairing the template uses for buttons and headings. */
export function accentContrastVsWhite(plan: SitePlan): number {
  const hex = COLOR_OPTIONS.find((c) => c.id === plan.accent)?.hex ?? "#334155";
  return contrastRatio(hex, "#ffffff");
}

function allText(plan: SitePlan): string[] {
  const out: string[] = [plan.tagline, plan.seo.title, plan.seo.description];
  for (const s of plan.sections) {
    out.push(s.title, s.body, s.cta ?? "");
    for (const i of s.items) out.push(i.title, i.text, i.price ?? "");
  }
  // Store copy is copy: filler and invented claims in product text fail
  // the same checks as filler in section text.
  if (plan.store) {
    out.push(plan.store.announcement ?? "", plan.store.shippingNote, plan.store.returnsNote);
    for (const p of plan.store.products) out.push(p.name, p.description);
    for (const c of plan.store.collections) out.push(c.label, c.description ?? "");
  }
  return out.filter(Boolean);
}

function wordsOf(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function pageWords(page: SitePlan["pages"][number]): number {
  return page.sections.reduce((n, s) => n + wordsOf(s.title) + wordsOf(s.body) + s.items.reduce((m, i) => m + wordsOf(i.title) + wordsOf(i.text), 0), 0);
}

const quotesGiven = (req: WebsiteRequest) => /["“”']/.test(req.facts) || /\btestimonial|review|quote/i.test(req.facts);
const hoursGiven = (req: WebsiteRequest) => req.demoMode || /\d|mon|tue|wed|thu|fri|sat|sun|daily|open/i.test(req.facts);

/** A feature only counts toward completeness when the facts could support
 *  it: testimonials need supplied quotes, hours need supplied hours. A
 *  draft is not punished for omitting a section the brief made impossible. */
function featureSection(feature: string): string | null {
  switch (feature) {
    case "contact-form": return "contact";
    case "process": return "process";
    case "gallery": return "gallery";
    case "hours": return "hours";
    case "testimonials": return "testimonials";
    case "cta": return "cta";
    case "store": return "shop";
    default: return null;
  }
}

function featureSupported(feature: string, req: WebsiteRequest): boolean {
  if (feature === "testimonials") return quotesGiven(req);
  if (feature === "hours") return hoursGiven(req);
  return true;
}

/** Score a candidate draft against the brief. Pure: no network, no model. */
export function scoreDraft(plan: SitePlan, req: WebsiteRequest, opts?: { recentFingerprints?: SiteFingerprint[] }): QualityScore {
  const checks: QualityCheck[] = [];
  const all = plan.sections;
  const source = personText(req);
  const sourceLower = source.toLowerCase();
  const noPrices = refusesPrices(req);

  // Completeness: every requested page is there.
  const missingPages = req.layout === "multi"
    ? req.pages.filter((id) => !plan.pages.some((p) => p.key === id))
    : req.pages.filter((id) => {
        const opt = PAGE_OPTIONS.find((o) => o.id === id);
        return opt ? !all.some((s) => s.type === opt.section) : false;
      });
  checks.push({
    id: "pages-complete", label: "Every requested page is present", weight: 15,
    passed: missingPages.length === 0,
    detail: missingPages.length ? `Missing: ${missingPages.join(", ")}` : `${plan.pages.length} pages, all requested ones present`,
  });

  // Fullness (2026-12-01, raised 2026-12-03): every page beyond Home
  // carries at least three sections of its own. A one- or two-section
  // inner page reads as a stub next to the full home page — the
  // converter adds the hero and the closing CTA, but the page itself
  // still needs supporting content. The audit showed inner pages at
  // 14–53 words; the bar below is the word-count half of the same rule.
  const thinPages = plan.pages.filter((p) => p.key !== "home" && p.sections.length < 3).map((p) => p.key);
  checks.push({
    id: "pages-filled", label: "Every page beyond Home has at least three sections", weight: 15,
    passed: thinPages.length === 0,
    detail: thinPages.length ? `Thin pages (under 3 sections): ${thinPages.join(", ")}` : `${plan.pages.length} pages, every inner page has 3+ sections`,
  });

  // Depth: an inner page with three thin sections is still a stub.
  // 120+ words of specific copy per inner page is the floor the audit
  // set (the audited inner pages ran 14–53 words).
  const shallowPages = plan.pages.filter((p) => p.key !== "home" && pageWords(p) < 120).map((p) => `${p.key} (${pageWords(p)} words)`);
  checks.push({
    id: "pages-deep", label: "Every inner page carries 120+ words of specific copy", weight: 10,
    passed: shallowPages.length === 0,
    detail: shallowPages.length ? `Shallow pages: ${shallowPages.join(", ")}` : "Every inner page carries 120+ words",
  });

  // Topicality: every real photo's title must name the subject its
  // query asked for (the strict rule the finder uses). The audit's
  // bakery hero was a Swiss train station for a "bakery counter"
  // query — the old tag-only rule passed it, the title rule does not.
  // A photo whose query was never recorded (fixtures, old drafts)
  // is checked against the business industry instead.
  const offTopic: string[] = [];
  for (const s of all) {
    const photo = (image: NonNullable<PlanSection["image"]>, query: string | null, where: string) => {
      if (image.kind !== "photo") return;
      const q = query ?? req.industry;
      if (!photoTitleMatchesStrict(image.title ?? "", (image as { tags?: string[] }).tags ?? [], q)) {
        offTopic.push(`${where}: "${image.title}" is not a photo of ${q}`);
      }
    };
    if (s.image) photo(s.image, s.imageQuery ?? null, `${s.type} section`);
    if (s.type === "gallery" || s.type === "portfolio") {
      for (const i of s.items) if (i.image) photo(i.image, i.imageQuery ?? null, `${s.type} item "${i.title}"`);
    }
  }
  if (plan.store) {
    for (const p of plan.store.products) {
      if (p.image?.kind === "photo" && !photoTitleMatchesStrict(p.image.title ?? "", (p.image as { tags?: string[] }).tags ?? [], p.imageQuery ?? `${req.industry} ${p.name}`)) {
        offTopic.push(`product "${p.name}": "${p.image.title}" is not a photo of ${p.imageQuery ?? p.name}`);
      }
    }
  }
  checks.push({
    id: "images-ontopic", label: "Every photo is on-topic — its title names the subject asked for", weight: 15,
    passed: offTopic.length === 0,
    detail: offTopic.length ? offTopic.slice(0, 3).join("; ") : "Every photo's title names its subject",
  });

  // Store completeness (only when the site sells): the catalog must be
  // sellable — enough products, every one priced, described, in a real
  // collection, with a photo query and a real photo, plus the honest
  // shipping/returns notes and a featured product for the hero.
  const wantsStore = req.features.includes("store") || req.goal === "sell";
  if (wantsStore && plan.store) {
    const store = plan.store;
    const problems: string[] = [];
    if (store.products.length < 4) problems.push(`only ${store.products.length} products (need 4+)`);
    if (store.collections.length < 2) problems.push(`only ${store.collections.length} collection(s) (need 2+)`);
    const unpriced = store.products.filter((p) => !p.priceCents || p.priceCents <= 0).length;
    if (unpriced) problems.push(`${unpriced} product(s) without a price`);
    const undescribed = store.products.filter((p) => !p.description.trim()).length;
    if (undescribed) problems.push(`${undescribed} product(s) without a description`);
    const noQuery = store.products.filter((p) => !p.imageQuery?.trim()).length;
    if (noQuery) problems.push(`${noQuery} product(s) without a photo query`);
    const noPhoto = store.products.filter((p) => p.image?.kind !== "photo").length;
    if (noPhoto) problems.push(`${noPhoto} product(s) without a real photo`);
    const badCollection = store.products.filter((p) => !store.collections.some((c) => c.id === p.collectionId)).length;
    if (badCollection) problems.push(`${badCollection} product(s) in a collection that does not exist`);
    if (!store.featuredId || !store.products.some((p) => p.id === store.featuredId)) problems.push("no featured product set");
    if (!store.shippingNote.trim() || !store.returnsNote.trim()) problems.push("shipping or returns note missing");
    checks.push({
      // Weight 20 (2026-12-03), same as built-store: at 15 a store
      // failing only this check scored 90 and cleared the accept bar
      // with a photo-less product. An incomplete store must not ship.
      id: "store-complete", label: "Store is complete — 4+ priced, described, photographed products in 2+ collections, featured product, shipping and returns notes", weight: 20,
      passed: problems.length === 0,
      detail: problems.length ? problems.join("; ") : `${store.products.length} products in ${store.collections.length} collections, all priced, described and photographed`,
    });
  }

  // Variety: a site built from the same five section types every time
  // reads as a template with different words. Six or more distinct
  // section types, plus a seeded visual direction recorded on the
  // plan (drafts written before directions existed pass on breadth
  // alone — 8+ distinct types).
  const distinctTypes = new Set(all.map((s) => s.type));
  const hasDirection = !!plan.variation?.directionId;
  checks.push({
    id: "variety", label: "The site draws on a varied section library, not the same five sections", weight: 10,
    passed: distinctTypes.size >= 6 && (hasDirection || distinctTypes.size >= 8),
    detail: hasDirection
      ? `${distinctTypes.size} distinct section types, direction "${plan.variation!.directionId}" (seed ${plan.variation!.seed})`
      : `${distinctTypes.size} distinct section types, no visual direction recorded`,
  });

  // Cross-generation variety (R9): a draft that is a near-clone of a
  // recent generation by the same user is not variety, however good it
  // looks alone. Only applies when the caller passes recent
  // fingerprints — the eval harness and old drafts have no memory, so
  // they are unaffected. The generator re-rolls the direction before
  // scoring, so this is the backstop: a collision that survives the
  // re-roll still costs 10 points and is named in Studio, instead of
  // scoring 100 as a twin.
  if (opts?.recentFingerprints?.length) {
    const fp = planFingerprint(plan);
    const collision = opts.recentFingerprints.find((r) => !fingerprintsDistinct(fp, r).distinct);
    checks.push({
      id: "cross-generation-variety", label: "The site is not a near-clone of a recent generation", weight: 10,
      passed: !collision,
      detail: collision
        ? `near-clone of a recent generation (direction "${collision.parts.direction}", preset "${collision.parts.preset}") — re-roll the direction or vary the brief`
        : `distinct from ${opts.recentFingerprints.length} recent generation(s)`,
    });
  }

  // Completeness: every supportable requested feature became a section.
  const missingFeatures = req.features.filter((f) => {
    if (!featureSupported(f, req)) return false;
    const type = featureSection(f);
    if (!type) return false;
    const sections = all.filter((s) => s.type === type);
    if (!sections.length) return true;
    if (f === "testimonials") return sections[0]!.items.length < 3;
    return false;
  });
  checks.push({
    id: "features-complete", label: "Every requested feature became a section", weight: 15,
    passed: missingFeatures.length === 0,
    detail: missingFeatures.length ? `Missing sections for: ${missingFeatures.join(", ")}` : "All requested features are sections",
  });

  const hero = plan.pages[0]?.sections[0];
  checks.push({
    id: "hero-cta", label: "Home opens with a hero that has a call to action", weight: 5,
    passed: hero?.type === "hero" && !!hero.cta,
    detail: hero?.type === "hero" ? (hero.cta ? `Hero CTA: "${hero.cta}"` : "Hero has no call to action") : "First section is not a hero",
  });

  const mismatches = all.map(countMismatch).filter((m): m is string => !!m);
  // A process is a short guided sequence: fewer than 3 steps is not a
  // process, more than 5 is a manual. The bound is 3–5 (R44 — a
  // legitimate 5-step process used to fail this weight-10 check).
  const badProcess = all.filter((s) => s.type === "process" && (s.items.length < 3 || s.items.length > 5));
  checks.push({
    id: "count-match", label: "Heading numbers match their lists", weight: 10,
    passed: mismatches.length === 0 && badProcess.length === 0,
    detail: [...mismatches, ...badProcess.map(() => "Process section needs 3 to 5 steps")].join("; ") || "All heading numbers match",
  });

  // No invented contact, prices, hours or claims: nothing in the plan that
  // was not in the request facts. Mirrors the checkPlan rules (demo mode
  // allows illustrative prices; a refused price never passes). Provenance
  // is whole-token, never substring: a phone matches only a phone the
  // brief actually gave, a price only its numeric value, an email only
  // the exact address — the shared rule in site-validate.ts (R21).
  const invented: string[] = [];
  const contacts = sourceContacts(source);
  for (const text of allText(plan)) {
    for (const m of text.match(EMAIL) ?? []) {
      if (isInventedEmail(m, contacts)) invented.push(`email ${m}`);
    }
    for (const m of text.match(PHONE) ?? []) {
      if (isInventedPhone(m, contacts)) invented.push(`phone ${m}`);
    }
    URL_RE.lastIndex = 0;
    if (URL_RE.test(text)) invented.push("link");
    URL_RE.lastIndex = 0;
    for (const m of text.match(MONEY) ?? []) {
      if (noPrices || (!req.demoMode && isInventedPrice(m, contacts))) invented.push(`price ${m}`);
    }
    MONEY.lastIndex = 0;
    const claim = CLAIMS.exec(text);
    if (claim && !containsPhrase(sourceLower, claim[0].toLowerCase())) invented.push(`claim "${claim[0]}"`);
    CLAIMS.lastIndex = 0;
  }
  // Customer quotes belong in the testimonials section only (R26): a
  // quote attribution anywhere else in the copy is invented social
  // proof, even when paraphrased from a supplied quote. Testimonials
  // items are the one legitimate path, so they are skipped here.
  const quoteTexts: string[] = [plan.tagline, plan.seo.title, plan.seo.description];
  for (const s of all) {
    if (s.type === "testimonials") continue;
    quoteTexts.push(s.title, s.body, s.cta ?? "");
    for (const i of s.items) quoteTexts.push(i.title, i.text, i.price ?? "");
  }
  if (plan.store) {
    quoteTexts.push(plan.store.announcement ?? "", plan.store.shippingNote, plan.store.returnsNote);
    for (const p of plan.store.products) quoteTexts.push(p.name, p.description);
    for (const c of plan.store.collections) quoteTexts.push(c.label, c.description ?? "");
  }
  for (const text of quoteTexts) {
    if (QUOTE_ATTRIBUTION.test(text)) invented.push("customer quote");
  }
  checks.push({
    id: "no-invented", label: "No invented contact details, prices or claims", weight: 15,
    passed: invented.length === 0,
    detail: invented.length ? `Invented: ${[...new Set(invented)].slice(0, 3).join("; ")}` : "Everything in the draft comes from the brief",
  });

  // Real images with credits: every gallery/portfolio image is a real
  // credited photo or intentional site-specific art — never a placeholder,
  // never a bare tile. This check always applies now: a draft with no real
  // photo anywhere fails it, and a brief that asked for a gallery fails
  // it when the gallery carries no real photo. Art alone is not a photo.
  const imaged: Array<{ image: NonNullable<PlanSection["image"]>; where: string }> = [];
  for (const s of all) {
    if (s.image) imaged.push({ image: s.image, where: `${s.type} section` });
    if (s.type === "gallery" || s.type === "portfolio") {
      for (const i of s.items) if (i.image) imaged.push({ image: i.image, where: `${s.type} item "${i.title}"` });
    }
  }
  const gallerySections = all.filter((s) => s.type === "gallery" || s.type === "portfolio");
  const bareItems = gallerySections.flatMap((s) => s.items).filter((i) => !i.image);
  const badImages = imaged.filter(({ image }) => {
    if (image.kind === "art") return false;
    if (!image.creator || !image.license || !image.sourceUrl) return true;
    return PLACEHOLDER.test(image.url) || PLACEHOLDER.test(image.alt ?? "") || PLACEHOLDER.test(image.title ?? "");
  });
  const realPhotos = imaged.filter(({ image }) => image.kind === "photo").length;
  const galleryPhotos = gallerySections
    .flatMap((s) => s.items)
    .filter((i) => i.image?.kind === "photo").length;
  const wantsGallery = req.features.includes("gallery");
  // Photos optional (nothing in the brief needs them) and none loaded: a deliberate text-first draft, not a defect.
  const textFirstOk = realPhotos === 0 && imaged.length === 0 && photoRequirementIssue(plan, req) === null;
  checks.push({
    id: "images-credited", label: "Real images with credits, no placeholders", weight: 10,
    passed: bareItems.length === 0 && badImages.length === 0 && (realPhotos > 0 || textFirstOk) && (!wantsGallery || galleryPhotos > 0),
    detail: [
      bareItems.length ? `${bareItems.length} gallery item(s) with no image` : "",
      badImages.length ? `${badImages.length} image(s) uncredited or placeholder: ${badImages.map((b) => b.where).slice(0, 2).join("; ")}` : "",
      realPhotos === 0 && !textFirstOk ? "no real photo in the draft" : "",
      wantsGallery && galleryPhotos === 0 ? "gallery carries no real photo" : "",
    ].filter(Boolean).join("; ") || `${imaged.length} image(s), all credited`,
  });

  // SEO: title under 60 chars, description under 155 that names the
  // business or describes what it offers.
  const seoTitleOk = plan.seo.title.length > 0 && plan.seo.title.length <= 60;
  const descWords = new Set(plan.seo.description.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
  const briefWords = new Set((req.description + " " + req.audience).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
  const shared = [...descWords].filter((w) => briefWords.has(w)).length;
  const seoDescOk = plan.seo.description.length > 0 && plan.seo.description.length <= 155
    && (plan.seo.description.toLowerCase().includes(req.name.toLowerCase()) || shared >= 2);
  checks.push({
    id: "seo", label: "SEO title and description fit and name the business", weight: 5,
    passed: seoTitleOk && seoDescOk,
    detail: [
      seoTitleOk ? "" : `title is ${plan.seo.title.length} characters (max 60)`,
      seoDescOk ? "" : "description does not name the business or its offer",
    ].filter(Boolean).join("; ") || `title ${plan.seo.title.length} chars, description ${plan.seo.description.length} chars`,
  });

  // Design: the primary action serves the stated goal.
  const wantAction = ACTION_BY_GOAL[req.goal] ?? "contact";
  checks.push({
    id: "design-action", label: "Design's primary action serves the site goal", weight: 5,
    passed: plan.design.primaryAction === wantAction,
    detail: `goal "${req.goal}" wants "${wantAction}", design says "${plan.design.primaryAction}"`,
  });

  // Design: accent colour holds a contrast floor on white, and the type
  // scale and spacing are real choices, not missing. (Designesy-style
  // deterministic checks, embedded — the harness never shells out.)
  // Floor is 3:1 (WCAG large-text / non-text): every accent Forge offers
  // clears it (lowest is amber at 3.19), so a failure means a genuinely
  // unreadable pairing, not a strict palette.
  const ratio = accentContrastVsWhite(plan);
  const typeOk = ["sans", "serif", "display"].includes(plan.design.typography)
    && ["compact", "balanced", "airy"].includes(plan.design.spacing);
  checks.push({
    id: "design-contrast", label: "Accent holds a 3:1 contrast floor on white; type scale present", weight: 5,
    passed: ratio >= 3 && typeOk,
    detail: `accent ${plan.accent} vs white is ${ratio.toFixed(2)}:1; typography ${plan.design.typography}, spacing ${plan.design.spacing}`,
  });

  // Copy: no generic filler, and no section left with neither body nor items.
  // The filler list is the Cudic brand-sheet banned-words list (2026-11-28):
  // marketing fluff that survives a product swap is not copy yet. Kept in
  // step with the same list in site-validate.ts and the generation prompt.
  const fillerHits = allText(plan).filter((t) => FILLER.test(t));
  const emptySections = all.filter((s) => s.type !== "cta" && !s.body && s.items.length === 0);
  const emptyTitles = all.filter((s) => !s.title);
  checks.push({
    id: "copy-quality", label: "Specific copy, no filler, no empty sections", weight: 10,
    passed: fillerHits.length === 0 && emptySections.length === 0 && emptyTitles.length === 0,
    detail: [
      fillerHits.length ? `${fillerHits.length} filler sentence(s)` : "",
      emptySections.length ? `${emptySections.length} empty section(s)` : "",
      emptyTitles.length ? `${emptyTitles.length} untitled section(s)` : "",
    ].filter(Boolean).join("; ") || "Every section has specific copy",
  });

  return combine(checks);
}

/** Score built site files: dead links/buttons, placeholder strings, image credits. */
export function scoreBuilt(files: Record<string, unknown>, plan: SitePlan): QualityScore {
  const checks: QualityCheck[] = [];
  const htmlFiles = Object.entries(files).filter(([path]) => path.endsWith(".html"));

  const dead = auditBuiltFiles(files as Record<string, string | Buffer>);
  checks.push({
    id: "built-no-dead-links", label: "Built site has no dead links or buttons", weight: 20,
    passed: dead.length === 0,
    detail: dead.length ? dead.slice(0, 3).join("; ") : "auditBuiltFiles: clean",
  });

  const placeholderHits: string[] = [];
  for (const [path, content] of htmlFiles) {
    const html = String(content);
    if (/href="#"/.test(html)) placeholderHits.push(`${path}: href="#"`);
    if (/lorem ipsum/i.test(html)) placeholderHits.push(`${path}: lorem ipsum`);
    if (/\/\/ placeholder image/i.test(html)) placeholderHits.push(`${path}: placeholder image`);
  }
  checks.push({
    id: "built-no-placeholders", label: "Built HTML has no placeholder copy or links", weight: 5,
    passed: placeholderHits.length === 0,
    detail: placeholderHits.length ? placeholderHits.slice(0, 3).join("; ") : "No placeholder strings in built HTML",
  });

  // Image credits: the build writes assets/CREDITS.md from the spec's
  // images; every photo slot must name a real photographer with a source
  // and a licence — "Unknown" means the credit never arrived.
  const hasPhotos = plan.sections.some((s) =>
    (s.type === "gallery" || s.type === "portfolio") && s.items.some((i) => i.image?.kind === "photo"));
  if (hasPhotos) {
    const credits = typeof files["assets/CREDITS.md"] === "string" ? String(files["assets/CREDITS.md"]) : "";
    const unknown = /Unknown/.test(credits);
    const slots = (credits.match(/^- .+$/gm) ?? []).length;
    checks.push({
      id: "built-images-credited", label: "Built site credits every photo", weight: 5,
      passed: !!credits && !unknown && slots > 0,
      detail: !credits ? "No CREDITS.md in the build" : unknown ? "A photo slot credits \"Unknown\"" : `${slots} photo slot(s) credited`,
    });
  }

  // Photos reach the page: a hero photo in the plan that never lands in
  // the built home page is a silent drop — the exact failure the live
  // Northside site shipped with. Applies whenever the plan carries a
  // hero photo.
  const heroPhoto = plan.pages[0]?.sections.find((s) => s.type === "hero")?.image?.kind === "photo";
  if (heroPhoto) {
    const homeHtml = String(files["index.html"] ?? "");
    const imgs = (homeHtml.match(/<img\b/g) ?? []).length;
    checks.push({
      id: "built-shows-photos", label: "Built home page shows the hero photo", weight: 10,
      passed: imgs > 0,
      detail: imgs > 0 ? `${imgs} <img> tag(s) in index.html` : "plan has a hero photo but index.html has no <img>",
    });
  }

  // Mobile nav by construction: every built site ships the hamburger
  // toggle in the nav markup and the mobile rules (collapse under
  // 768px) plus the horizontal-overflow guard in its CSS. A template
  // change that drops any of those fails here instead of on a phone.
  // The menu is a full-screen overlay (Brand Motion phone-first,
  // 2026-12-05), not a dropdown: the CSS must carry the fixed
  // full-viewport menu, the staggered link entrance, and the body
  // scroll lock that keeps the page behind it still.
  const css = String(files["css/site.css"] ?? "");
  const homeHtml = String(files["index.html"] ?? "");
  const navToggle = /class="nav-toggle"/.test(homeHtml);
  const navRules = /@media \(max-width: ?768px\)/.test(css) && /\.nav-toggle/.test(css) && /\.nav-open/.test(css);
  const overflowGuard = /overflow-x:\s*clip/.test(css);
  const fullscreenMenu =
    /\.nav-menu\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/.test(css) &&
    /fx-nav-link-in/.test(css) &&
    /body\.nav-locked\s*\{\s*overflow:\s*hidden/.test(css);
  checks.push({
    id: "built-mobile-nav", label: "Built site has a full-screen mobile menu and no-overflow guard", weight: 5,
    passed: navToggle && navRules && overflowGuard && fullscreenMenu,
    detail: [
      navToggle ? "" : "no .nav-toggle button in index.html",
      navRules ? "" : "CSS lacks the mobile nav rules",
      overflowGuard ? "" : "CSS lacks the overflow-x guard",
      fullscreenMenu ? "" : "mobile menu is not a full-screen overlay with staggered links and scroll lock",
    ].filter(Boolean).join("; ") || "hamburger toggle, full-screen mobile menu, staggered links, scroll lock and overflow guard present",
  });

  // Fullness on the built output (2026-12-01): every built page has
  // at least three content sections and a call-to-action band. The
  // nav, footer and account sections do not count — the converter
  // adds the hero and the closing CTA, so a page below three means
  // the converter's backstop did not run. A page with a single
  // section reads as a stub next to the full home page.
  const thinBuilt: string[] = [];
  for (const [path, content] of htmlFiles) {
    const html = String(content);
    const classes = [...html.matchAll(/<section[^>]*class="([^"]*)"/g)].map((m) => m[1]!);
    const contentSections = classes.filter((c) => !c.includes("nav-section") && !c.includes("forge-account"));
    const hasCta = contentSections.some((c) => c.split(/\s+/).includes("cta"));
    // The checkout page carries no marketing CTA band on purpose: its
    // own confirmation block ends with "Continue shopping", and a
    // second identical button stacked below it read as a bug (R24).
    // Its call to action is the order form itself, and with the band
    // gone it has two counted sections (hero + form — the footer is a
    // <footer>, not a <section>), so the floor is 2 there, not 3.
    const isCheckout = path === "checkout.html";
    const minSections = isCheckout ? 2 : 3;
    if (contentSections.length < minSections || (!isCheckout && !hasCta)) {
      thinBuilt.push(`${path}: ${contentSections.length} section(s)${hasCta || isCheckout ? "" : ", no call-to-action"}`);
    }
  }
  checks.push({
    id: "built-pages-complete", label: "Every built page is full — at least 3 sections and a call-to-action band", weight: 5,
    passed: thinBuilt.length === 0,
    detail: thinBuilt.length ? thinBuilt.slice(0, 3).join("; ") : "every built page is full (checkout: hero + form, no marketing band)",
  });

  // No empty lists (R8): a section whose items were all dropped must
  // never ship as a bare heading over an empty <ol>/<ul> — the
  // "Recent builds" section did exactly that and the gate scored it
  // 100. The converter is fixed to render the copy as a feature
  // section instead, so this is the backstop: any empty list in the
  // built HTML fails here and names the page.
  const emptyLists: string[] = [];
  for (const [path, content] of htmlFiles) {
    const html = String(content);
    for (const m of html.matchAll(/<(ol|ul)([^>]*)>([\s\S]*?)<\/\1>/g)) {
      if (!/<li[\s>]/.test(m[3]!)) {
        const cls = /class="([^"]*)"/.exec(m[2]!)?.[1];
        emptyLists.push(`${path}: empty <${m[1]}${cls ? ` class="${cls}"` : ""}>`);
      }
    }
  }
  checks.push({
    id: "built-no-empty-lists", label: "No built page ships an empty list — a section with no items renders its copy, not a bare heading", weight: 10,
    passed: emptyLists.length === 0,
    detail: emptyLists.length ? emptyLists.slice(0, 3).join("; ") : "every list in the built HTML has items",
  });

  // Full-bleed photo interlude (2026-12-01, pinned 2026-12-02, unpinned
  // 2026-12-05): the home page carries the near-full-screen photo with
  // a review over it whenever the plan has a gallery photo — as a
  // scrubbed two-step sequence (the photo rises first, the quote only
  // on continued scroll), not a joint fade and NOT a pin: the pin cost
  // 0.88 CLS at engagement on every site with an interlude (measured
  // on the northside regen), so the gate now fails a reintroduced pin.
  // A converter change that drops the reveal, or a template change that
  // unwires it, fails here instead of on a phone.
  const galleryPhoto = plan.pages
    .flatMap((p) => p.sections)
    .some((s) => s.type === "gallery" && s.items.some((i) => i.image?.kind === "photo"));
  if (galleryPhoto) {
    const interlude = /<section[^>]*class="[^"]*\binterlude\b[^"]*"/.test(homeHtml);
    const interludeImg = /<section[^>]*class="[^"]*\binterlude\b[^"]*"[\s\S]*?<img\b/.test(homeHtml);
    const interludeQuote = /<blockquote[^>]*class="[^"]*interlude-quote[^"]*"/.test(homeHtml);
    const interludeReveal = /<section[^>]*\bdata-reveal="interlude"/.test(homeHtml);
    const fxJs = String(files["js/fx.js"] ?? "");
    const revealWired = fxJs.includes("interlude-reveal") && /ScrollTrigger/.test(fxJs) && /\.interlude\.fullbleed\[data-reveal/.test(fxJs);
    // The reveal must not pin: pin engagement cost 0.88 CLS on the
    // northside regen, so a reintroduced pin fails the gate.
    const noPin = !/pin:\s*true/.test(fxJs);
    // The reveal timeline sets the overlay's starting state in JS only;
    // a CSS rule that hides it until reveal would leave the quote
    // invisible when the timeline never runs.
    const noHiddenOverlay = !css.includes(".interlude-overlay { opacity:0");
    checks.push({
      id: "built-interlude", label: "Built home page has the photo interlude reveal — photo rises first, quote after, as you scroll past (no pin)", weight: 5,
      passed: interlude && interludeImg && interludeQuote && interludeReveal && revealWired && noPin && noHiddenOverlay,
      detail: [
        interlude ? "" : "no interlude section in index.html",
        interludeImg ? "" : "interlude has no photo",
        interludeQuote ? "" : "interlude has no review quote",
        interludeReveal ? "" : "interlude section lacks data-reveal=\"interlude\"",
        revealWired ? "" : "js/fx.js lacks the interlude reveal ScrollTrigger sequence",
        noPin ? "" : "js/fx.js pins the interlude (0.88 CLS at pin engagement)",
        noHiddenOverlay ? "" : "CSS still hides the interlude overlay until reveal",
      ].filter(Boolean).join("; ") || "interlude reveal with photo and review present in index.html",
    });
  }

  // Curated motion vocabulary (2026-12-02): the converter picks the
  // site's effects from the plan, and build.js must land them in the
  // built files — a pick that never ships is the same failure as the
  // 2026-12-01 motionless site. Each effect is verified by its marker
  // in the built output, only when the plan carries the section that
  // picks it. The depth hero moves on its own data-depth layers
  // instead of data-parallax, so either counts for parallax.
  const fxCss = String(files["css/fx.css"] ?? "");
  const fxJs = String(files["js/fx.js"] ?? "");
  const appJs = String(files["js/app.js"] ?? "");
  const allHtml = htmlFiles.map(([, content]) => String(content)).join("\n");
  const heroPhotoRendered = /<section[^>]*class="[^"]*\bhero\b[^"]*"[\s\S]*?<img\b/.test(homeHtml);
  const effects = pickMotionEffects(plan);
  const motionFailures: string[] = [];
  for (const effect of effects) {
    switch (effect) {
      case "kinetic-type":
        if (!/\.hero h1 \.w/.test(css)) motionFailures.push("kinetic-type: no word-split hero headline rule in site.css");
        break;
      case "parallax":
        if (heroPhotoRendered && !/data-parallax/.test(homeHtml) && !/data-depth/.test(homeHtml)) {
          motionFailures.push("parallax: hero photo renders but neither data-parallax nor data-depth is present");
        }
        break;
      case "mask-reveal":
        if (heroPhotoRendered && (!/fx-mask-reveal/.test(homeHtml) || !/\.fx-mask-reveal/.test(fxCss))) {
          motionFailures.push("mask-reveal: section class or kit rule missing");
        }
        break;
      case "count-up":
        if (!/data-count/.test(allHtml)) motionFailures.push("count-up: no data-count value in the built pages");
        break;
      case "pop-in":
        if (!/fx-pop-in/.test(allHtml) || !/\.fx-pop-in/.test(fxCss)) {
          motionFailures.push("pop-in: section class or kit rule missing");
        }
        break;
      case "light-sweep":
        if (!/fx-sweep/.test(allHtml) || !/\.fx-sweep/.test(fxCss)) {
          motionFailures.push("light-sweep: main class or kit rule missing");
        }
        break;
      case "line-draw":
        if (!/fx-line-draw/.test(allHtml) || !/\.fx-line-draw/.test(fxCss)) {
          motionFailures.push("line-draw: section class or kit rule missing");
        }
        break;
      case "stagger":
        if (!/fx-stagger/.test(allHtml) || !/\.fx-stagger/.test(fxCss)) {
          motionFailures.push("stagger: section class or kit rule missing");
        }
        break;
      case "overshoot":
        if (!/--spring-touch/.test(fxCss)) motionFailures.push("overshoot: no shared spring in the kit");
        break;
      case "hero-zoom":
        if (heroPhotoRendered && (!/fx-hero-zoom/.test(homeHtml) || !/\.fx-hero-zoom/.test(css))) {
          motionFailures.push("hero-zoom: hero photo renders but the load-zoom class or rule is missing");
        }
        break;
      case "scene-assemble":
        // Brand Motion scroll story (2026-12-05): the feature section
        // carries the class, the kit carries the perspective rule, and
        // fx.js carries the scrubbed assembly timeline.
        if (!/fx-scene-assemble/.test(allHtml) || !/\.fx-scene-assemble/.test(fxCss) || !/scene-assemble/.test(fxJs)) {
          motionFailures.push("scene-assemble: section class, kit rule or fx.js wiring missing");
        }
        break;
    }
  }
  checks.push({
    id: "built-motion-effects", label: "Built site ships the motion vocabulary picked for it", weight: 5,
    passed: motionFailures.length === 0,
    detail: motionFailures.length ? motionFailures.slice(0, 3).join("; ") : `${effects.length} effect(s) picked and present: ${effects.join(", ")}`,
  });

  // Smooth scroll (Brand Motion, 2026-12-05): Lenis is vendored and
  // wired on every site — a kit that silently drops it ships a site
  // with no smooth scroll and no scroll stories (the 2026-12-01
  // motionless-site failure). The vendor file must be in the build,
  // fx.js must contain the Lenis wiring with its reduced-motion
  // guard, and the page must configure smooth: true.
  {
    const lenisVendor = String(files["js/vendor/lenis.min.js"] ?? "").length > 1000;
    const lenisWired = /new window\.Lenis/.test(fxJs) && /prefers-reduced-motion: reduce/.test(fxJs);
    const smoothConfigured = /window\.FORGE_EFFECTS\s*=\s*\{[^}]*"smooth":\s*true/.test(allHtml);
    checks.push({
      id: "built-smooth-scroll", label: "Built site wires Lenis smooth scroll with a reduced-motion guard", weight: 5,
      passed: lenisVendor && lenisWired && smoothConfigured,
      detail: [
        lenisVendor ? "" : "js/vendor/lenis.min.js missing from the build",
        lenisWired ? "" : "fx.js lacks the Lenis wiring or its reduced-motion guard",
        smoothConfigured ? "" : "no window.FORGE_EFFECTS smooth: true in the built pages",
      ].filter(Boolean).join("; ") || "Lenis vendored, wired in fx.js with reduced-motion guard, smooth: true configured",
    });
  }

  // Performance budget (Brand Motion, 2026-12-05): performance is a
  // feature, not an afterthought. The budget is enforced on the built
  // files — no render-blocking external scripts or stylesheets, the
  // hero image eager (it is the LCP element), below-fold images lazy,
  // and the JS/CSS payload under the measured budget (vendor GSAP +
  // ScrollTrigger + Lenis ~140KB, app.js ~53KB, fx.js ~17KB, store.js
  // ~15KB on shop sites; budgets set with headroom from the Dec 2026
  // regen). Real CLS/LCP numbers are measured on regenerated sites,
  // never asserted from this static check alone.
  {
    const perfFailures: string[] = [];
    // No render-blocking external scripts: every <script src> must
    // carry defer or async. Inline config scripts (no src) are tiny
    // and run before the deferred app.js by design.
    for (const [path, content] of htmlFiles) {
      const html = String(content);
      for (const m of html.matchAll(/<script\b([^>]*)>/g)) {
        const attrs = m[1]!;
        if (/src=/.test(attrs) && !/\b(defer|async)\b/.test(attrs)) {
          perfFailures.push(`${path}: render-blocking script ${attrs.trim().slice(0, 60)}`);
        }
      }
      // No external stylesheets: all CSS is local (the Google Fonts
      // stylesheet is never emitted — fonts fall back to system stacks).
      if (/<link[^>]*rel="stylesheet"[^>]*href="https?:/.test(html)) {
        perfFailures.push(`${path}: external render-blocking stylesheet`);
      }
    }
    // Hero image eager + fetchpriority (it is the LCP element);
    // every other image lazy.
    const heroSection = /<section[^>]*class="[^"]*\bhero\b[^"]*"[\s\S]*?<\/section>/.exec(homeHtml)?.[0] ?? "";
    const heroImgs = [...heroSection.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    if (heroImgs.length > 0) {
      const first = heroImgs[0]!;
      if (!/loading="eager"/.test(first) || !/fetchpriority="high"/.test(first)) {
        perfFailures.push("hero image is not eager with fetchpriority high");
      }
    }
    for (const [path, content] of htmlFiles) {
      const html = String(content);
      // Strip every hero section (its first image is eager by
      // design), then every remaining <img> must be lazy.
      const withoutHero = html.replace(/<section[^>]*class="[^"]*\bhero\b[^"]*"[\s\S]*?<\/section>/g, "");
      for (const m of withoutHero.matchAll(/<img\b[^>]*>/g)) {
        if (!/loading="lazy"/.test(m[0])) perfFailures.push(`${path}: non-hero <img> without loading="lazy"`);
      }
      // Every photo reserves its space: width+height from the probed
      // bytes (buildSite stamps them). A lazy photo with no reserved
      // space pushes the page down when it loads — measured 0.88 CLS
      // on a regenerated site, all of it from unreserved gallery photos.
      for (const m of html.matchAll(/<img\b[^>]*>/g)) {
        if (!/\swidth="\d+"/.test(m[0]) || !/\sheight="\d+"/.test(m[0])) {
          perfFailures.push(`${path}: <img> without width+height (${m[0].slice(0, 80)})`);
        }
      }
    }
    // Payload budgets (bytes, measured Dec 2026 regen + headroom).
    const jsBytes = Object.entries(files)
      .filter(([p]) => p.startsWith("js/") && p.endsWith(".js"))
      .reduce((n, [, c]) => n + String(c).length, 0);
    const cssBytes = Object.entries(files)
      .filter(([p]) => p.startsWith("css/") && p.endsWith(".css"))
      .reduce((n, [, c]) => n + String(c).length, 0);
    if (jsBytes > 250_000) perfFailures.push(`JS payload ${jsBytes} bytes exceeds the 250KB budget`);
    if (cssBytes > 100_000) perfFailures.push(`CSS payload ${cssBytes} bytes exceeds the 100KB budget`);
    checks.push({
      id: "built-performance", label: "Built site meets the performance budget — deferred scripts, eager hero, lazy images with reserved space, JS under 250KB, CSS under 100KB", weight: 10,
      passed: perfFailures.length === 0,
      detail: perfFailures.length ? perfFailures.slice(0, 3).join("; ") : `JS ${jsBytes} bytes, CSS ${cssBytes} bytes, hero eager, images lazy with width+height`,
    });
  }

  // Agent-readable build notes (Brand Motion, 2026-12-05): every
  // built site ships a README and an AGENTS.md a coding agent reads
  // first, generated from the spec — the README names the business,
  // the palette accent and the motion effects; AGENTS.md states the
  // motion system and the file layout as rules.
  {
    const readme = typeof files["README.md"] === "string" ? String(files["README.md"]) : "";
    const agents = typeof files["AGENTS.md"] === "string" ? String(files["AGENTS.md"]) : "";
    const noteFailures: string[] = [];
    if (!readme) noteFailures.push("no README.md in the build");
    else {
      if (!readme.includes(plan.businessName)) noteFailures.push("README.md does not name the business");
      if (!/accent #[0-9a-f]{6}/i.test(readme)) noteFailures.push("README.md does not list the palette accent");
      const missingEffects = effects.filter((e) => !readme.includes(e));
      if (missingEffects.length) noteFailures.push(`README.md does not list motion effect(s): ${missingEffects.join(", ")}`);
    }
    if (!agents) noteFailures.push("no AGENTS.md in the build");
    else {
      if (!/Motion system/.test(agents)) noteFailures.push("AGENTS.md does not describe the motion system");
      if (!/## Layout/.test(agents)) noteFailures.push("AGENTS.md does not describe the file layout");
    }
    checks.push({
      id: "built-build-notes", label: "Built site ships agent-readable build notes — README + AGENTS.md from the spec", weight: 5,
      passed: noteFailures.length === 0,
      detail: noteFailures.length ? noteFailures.slice(0, 3).join("; ") : "README.md + AGENTS.md present, business + palette + motion named",
    });
  }

  // Design rules (2026-12-02, design-terms reel): the template's
  // promises, checked against the built output — 65ch body copy,
  // 44px buttons, tabular figures, reserved image space, a process
  // that shows its progress, and a dialog that grows from the tap.
  // Each rule is checked only when the component it governs exists
  // in the built output.
  const designFailures: string[] = [];
  if (!/max-width:\s*65ch/.test(css)) designFailures.push("no 65ch body-copy rule in site.css");
  // Anchored to the start of a line: section rules like
  // ".cta.band .btn { ... box-shadow: ... }" end in ".btn {" too,
  // and an unanchored match let a site with no resting shadow on
  // the base .btn pass (2026-12-03).
  if (!/^\.btn\s*\{[^}]*min-height:\s*44px/m.test(css)) designFailures.push("no 44px min-height on .btn");
  // Press (Jones 2026-12-02): every button shrinks when pressed, and
  // a raised button carries a shadow at rest that shrinks with it.
  if (!/^\.btn\s*\{[^}]*box-shadow:/m.test(css)) designFailures.push("no resting shadow on .btn");
  const btnActive = /^\.btn:active\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "";
  if (!/transform:\s*scale\(0\.97\)/.test(btnActive) || !/box-shadow:/.test(btnActive)) {
    designFailures.push(".btn:active has no press shrink + shadow");
  }
  if (!/button:active\s*\{[^}]*transform:\s*scale\(0\.97\)/.test(css)) {
    designFailures.push("no press scale on every button");
  }
  const hasServicesOrMenu = plan.sections.some((s) => s.type === "services" || s.type === "menu");
  if (hasServicesOrMenu && !/\.services p,\s*\.menu li\s*\{[^}]*font-variant-numeric:\s*tabular-nums/.test(css)) {
    designFailures.push("no tabular figures for services/menu prices");
  }
  const hasGallerySection = plan.sections.some((s) => s.type === "gallery" || s.type === "portfolio");
  // Any gallery presentation counts: grid/masonry use .gallery-item img,
  // the carousel uses .gallery-slide img, the horizontal scroll uses
  // .hscroll-item img — all three reserve 4/3. The old regex only knew
  // .gallery-item, so the playful direction's carousel failed the gate
  // even though its images reserve space (live 2026-12-03).
  if (hasGallerySection && !/(?:\.gallery-item|\.gallery-slide|\.hscroll-item) img\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/.test(css)) {
    designFailures.push("gallery images reserve no aspect-ratio");
  }
  const hasProcessSection = plan.sections.some((s) => s.type === "process");
  if (hasProcessSection && !/Step 1 of/.test(allHtml)) {
    designFailures.push('no "Step 1 of" progress label in the built pages');
  }
  if (/booking-modal/.test(allHtml)) {
    if (!/transform-origin:\s*var\(--fx-origin-x,\s*50%\)\s*var\(--fx-origin-y,\s*50%\)/.test(css)) {
      designFailures.push("booking dialog has no tap-point transform-origin");
    }
    if (!/--fx-origin-x/.test(appJs)) designFailures.push("app.js never sets the dialog origin from the tap");
  }
  checks.push({
    id: "built-design-rules", label: "Built site follows the design rules — 65ch, 44px targets, tabular figures, reserved space, step progress, origin-aware dialog, pressable buttons", weight: 5,
    passed: designFailures.length === 0,
    detail: designFailures.length ? designFailures.slice(0, 3).join("; ") : "65ch copy, 44px buttons, tabular figures, reserved gallery space, step progress, dialog origin and button press present",
  });

  // Mobile hacks (2026-12-02, mobile-hacks reel): the checkable ones
  // — 16px fields so iPhones never zoom, no tap flash, no double-tap
  // zoom delay, hover only where a pointer exists, the right keyboard
  // per field, Send on the last field, a dialog that traps its own
  // scroll, and scroll-snap on the scroll carousels. Bare :hover
  // rules are found by stripping every @media (hover: hover) block
  // (brace-matched) and counting what is left.
  const mobileFailures: string[] = [];
  if (!/-webkit-tap-highlight-color:\s*transparent/.test(css)) {
    mobileFailures.push("no -webkit-tap-highlight-color: transparent rule");
  }
  if (!/a,\s*button\s*\{\s*touch-action:\s*manipulation/.test(css)) {
    mobileFailures.push("no touch-action: manipulation on links and buttons");
  }
  if (!/@media \(hover: hover\)/.test(css + fxCss)) {
    mobileFailures.push("no @media (hover: hover) block in the built CSS");
  }
  const stripHoverMediaBlocks = (text: string): string => {
    let out = "";
    let i = 0;
    while (i < text.length) {
      const at = text.indexOf("@media (hover: hover)", i);
      if (at === -1) {
        out += text.slice(i);
        break;
      }
      out += text.slice(i, at);
      const open = text.indexOf("{", at);
      if (open === -1) {
        out += text.slice(at);
        break;
      }
      let depth = 0;
      let j = open;
      for (; j < text.length; j++) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}") {
          depth--;
          if (depth === 0) break;
        }
      }
      i = j + 1;
    }
    return out;
  };
  const bareHovers = (stripHoverMediaBlocks(css + "\n" + fxCss).match(/:hover/g) ?? []).length;
  if (bareHovers > 0) mobileFailures.push(`${bareHovers} bare :hover rule(s) outside @media (hover: hover)`);
  if (!/\.form-field input,\s*\.form-field select,\s*\.form-field textarea\s*\{[^}]*font-size:\s*16px/.test(css)) {
    mobileFailures.push("no 16px form-field rule in site.css");
  }
  const hasContactSection = plan.sections.some((s) => s.type === "contact");
  if (hasContactSection && !/type="email"/.test(allHtml)) {
    mobileFailures.push("contact form has no type=email field");
  }
  if (/data-form-type="(booking|contact)"/.test(allHtml) && !/enterkeyhint="send"/.test(allHtml)) {
    mobileFailures.push("no enterkeyhint=send on the last form field");
  }
  if (/booking-modal/.test(allHtml) && !/overscroll-behavior:\s*contain/.test(css)) {
    mobileFailures.push("booking dialog lacks overscroll-behavior: contain");
  }
  if (/gallery-carousel|hscroll-static/.test(allHtml) && !/scroll-snap-type:\s*x mandatory/.test(css)) {
    mobileFailures.push("scroll carousel lacks scroll-snap-type: x mandatory");
  }
  checks.push({
    id: "built-mobile", label: "Built site follows the mobile rules — 16px fields, no tap flash, hover gated, right keyboards, Send on the last field, contained dialog scroll, snap carousels", weight: 5,
    passed: mobileFailures.length === 0,
    detail: mobileFailures.length ? mobileFailures.slice(0, 3).join("; ") : "16px fields, tap highlight off, touch-action set, hover gated, email keyboard, enterkeyhint send, dialog scroll contained, carousels snap",
  });

  // Store (built): a selling site must ship the shop — catalog page,
  // one page per product, a checkout page, the cart script, the cart
  // drawer and the announcement bar — and the checkout must carry the
  // honest no-payments-yet note. A store plan that builds to a
  // brochure fails here instead of on the owner's phone.
  if (plan.store) {
    const storeFailures: string[] = [];
    const storeJs = String(files["js/store.js"] ?? "");
    const shopHtml = String(files["shop.html"] ?? "");
    if (!shopHtml) storeFailures.push("no shop.html (catalog page)");
    for (const p of plan.store.products) {
      if (!files[`product-${p.id}.html`]) storeFailures.push(`no product page for "${p.name}"`);
    }
    const checkoutHtml = String(files["checkout.html"] ?? "");
    if (!checkoutHtml) storeFailures.push("no checkout.html");
    if (!storeJs) storeFailures.push("no js/store.js (cart + checkout)");
    else {
      if (!/localStorage/.test(storeJs)) storeFailures.push("store.js never persists the cart to localStorage");
      if (!/addToCart|cart-add/.test(storeJs)) storeFailures.push("store.js has no add-to-cart path");
    }
    if (shopHtml && !/cart-drawer/.test(shopHtml)) storeFailures.push("shop page has no cart drawer");
    if (shopHtml && !/announcement/.test(shopHtml)) storeFailures.push("shop page has no announcement bar");
    if (checkoutHtml && !/no payment is taken|real payments|connect Stripe/i.test(checkoutHtml)) {
      storeFailures.push("checkout page never says plainly that no payment is taken yet");
    }
    checks.push({
      id: "built-store", label: "Built store is complete — catalog, product pages, checkout, cart with localStorage, announcement bar, honest no-payment note", weight: 20,
      passed: storeFailures.length === 0,
      detail: storeFailures.length ? storeFailures.slice(0, 3).join("; ") : `${plan.store.products.length} product pages, shop + checkout built, cart persists`,
    });
  }

  // Phone motion (built): the effects must read at 390px, not only on
  // desktop — the hero zoom class + rule and at least one phone-width
  // media rule in the built CSS. A site whose motion only exists in
  // desktop transforms fails here.
  {
    const phoneFailures: string[] = [];
    const heroPhotoRendered = /<section[^>]*class="[^"]*\bhero\b[^"]*"[\s\S]*?<img\b/.test(homeHtml);
    if (heroPhotoRendered && !/fx-hero-zoom/.test(homeHtml)) phoneFailures.push("hero photo has no fx-hero-zoom class");
    if (!/\.fx-hero-zoom/.test(css)) phoneFailures.push("site.css has no .fx-hero-zoom rule");
    if (!/@media \(max-width: ?(768|480)px\)/.test(css)) phoneFailures.push("site.css has no phone-width media rule");
    checks.push({
      id: "built-phone-motion", label: "Built site's motion reads on a phone — hero zoom class + rule, phone-width media rules", weight: 10,
      passed: phoneFailures.length === 0,
      detail: phoneFailures.length ? phoneFailures.join("; ") : "hero zoom ships and phone-width rules present",
    });
  }

  return combine(checks);
}

/** One combined score for a draft, with the built output when available. */
export function scoreCandidate(plan: SitePlan, req: WebsiteRequest, builtFiles?: Record<string, unknown>, opts?: { recentFingerprints?: SiteFingerprint[] }): QualityScore {
  const draft = scoreDraft(plan, req, opts);
  if (!builtFiles) return draft;
  const built = scoreBuilt(builtFiles, plan);
  return combine([...draft.checks, ...built.checks]);
}

/**
 * Built checks that fail a deploy outright, whatever the combined score
 * (R43): a site with a dead link, a broken store, a missing hero photo
 * or no mobile nav must not go live, even if the draft half scored 100
 * and the failure only costs a few points. Everything else built-side
 * is reported in the score, not a blocker.
 */
export const BUILT_HARD_FAIL_CHECKS = [
  "built-no-dead-links",
  "built-store",
  "built-shows-photos",
  "built-mobile-nav",
] as const;

/** The hard-fail built checks this score failed, if any. */
export function builtHardFailures(score: QualityScore): QualityCheck[] {
  const hard = new Set<string>(BUILT_HARD_FAIL_CHECKS);
  return score.checks.filter((c) => hard.has(c.id) && !c.passed);
}

/** The failed checks of a score as plain labels, for error messages. */
export function failedCheckLabels(score: QualityScore): string[] {
  return score.checks.filter((c) => !c.passed).map((c) => `${c.label} — ${c.detail}`);
}

function combine(checks: QualityCheck[]): QualityScore {
  const applicableWeight = checks.reduce((n, c) => n + c.weight, 0);
  const passedWeight = checks.filter((c) => c.passed).reduce((n, c) => n + c.weight, 0);
  // Floored, never rounded: a gate must not round up across its own
  // accept bar — a draft at 89.7 that rounds to 90 would ship with a
  // failing check (2026-12-03).
  return {
    score: applicableWeight ? Math.floor((passedWeight / applicableWeight) * 100) : 0,
    checks,
    applicableWeight,
    passedWeight,
  };
}
