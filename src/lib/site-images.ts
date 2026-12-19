// Typed image, attribution and licence data for generated sites.
// A model never writes any of this: photos come from Openverse on the
// server, with Wikimedia Commons as the fallback when Openverse
// rate-limits the server (its anonymous quota is shared by the whole
// egress), and a visual "art" fallback is a site-specific SVG, never
// a grey tile.
export interface PhotoImage {
  kind: "photo";
  source: "openverse" | "commons";
  url: string;
  thumbUrl: string;
  alt: string;
  title: string;
  creator: string;
  creatorUrl: string | null;
  license: string;          // e.g. "by", "by-sa", "cc0", "pdm"
  licenseVersion: string | null;
  licenseUrl: string | null;
  sourceUrl: string;        // the photo's page, for the credit link
  /** The photo's own tags, kept so the quality gate can re-run the
   *  same strict topicality rule the finder used (title + tags). */
  tags?: string[];
}
export const ART_MOTIFS = ["wheel", "waves", "grid", "rings", "peaks"] as const;
export interface ArtImage { kind: "art"; motif: (typeof ART_MOTIFS)[number]; seed: number }
export type PlanImage = PhotoImage | ArtImage;

/**
 * Relevance: a candidate photo's title (and tags, for Openverse) must
 * name the business, not just share a generic word with the query.
 * Accept when the haystack contains the query's anchor word — the
 * first meaningful word, which is the industry, since attachImages
 * qualifies queries with it — or at least two distinct meaningful
 * query words. A single generic word ("close-up", "logo", "mechanic")
 * is how a bike shop ends up showing a beetle or an audiology logo.
 * Words in GENERIC_WORDS say nothing about the business, so they
 * never count toward the two-word match: "close-up" + "view" is what
 * let the beetle through for a bike shop's "Wheel trueing" item
 * (live 2026-11-29) — the title is "Close-up view of a
 * bioluminescent beetle Elateroidea", and both words are generic.
 * "close" is generic too: a foot photo whose title/tags contain
 * "close-up"/"close" matched the "close-up of" search rung for the
 * same "Wheel trueing" item (live 2026-12-01, by wrinkledgal) —
 * the anchor check below must not let a generic word pass alone
 * either, or the two-word exclusion is bypassed.
 */
const GENERIC_WORDS = new Set([
  "close-up", "closeup", "close", "view", "photo", "image", "picture", "shot",
  "scene", "detail", "background", "isolated", "portrait", "landscape",
  "man", "woman", "person", "people", "hand",
]);
export function photoTitleMatches(haystack: string, query: string): boolean {
  // Split on anything that is not a word character, so a hyphenated
  // "close-up" becomes "close" + "up" instead of one token that the
  // anchor check would accept on its own.
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 4)
    .map((w) => w.replace(/(ing|es|s)$/, ""));
  if (!words.length) return true;
  const hay = haystack.toLowerCase();
  const anchor = words[0]!;
  // A generic anchor never passes alone: "close-up" is in
  // GENERIC_WORDS for the two-word match, but the anchor check used
  // to accept it outright — that is how a foot photo matched the
  // "close-up of" rung. A generic anchor falls through to the
  // two-word match, where generic words never count.
  if (anchor.length >= 3 && !GENERIC_WORDS.has(anchor) && hay.includes(anchor)) return true;
  const hits = words.filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w) && hay.includes(w));
  return hits.length >= 2;
}

/** Meaningful query words, shared by the strict rule below. */
export function queryWords(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 4)
    .map((w) => w.replace(/(ing|es|s)$/, ""))
    .filter((w) => !GENERIC_WORDS.has(w));
}

/** Words that name the same thing a photo can show: "a mechanic truing
 *  a wheel" is a bicycle-repair photo even though the title never says
 *  "bicycle" or "repair". Without this, the strict rule rejects good
 *  real photos — and a rejected hero photo fails generation closed.
 *  Entries are stemmed the same way queryWords stems them, and the
 *  title match is a substring check, so unstemmed forms work too. */
const CONCEPTS: string[][] = [
  ["bicycle", "bike", "cycle", "cycl", "cycling", "cyclist", "wheel", "tyre", "tire", "pedal"],
  ["repair", "mechanic", "fix", "workshop", "maintenance", "tune", "tuneup"],
  ["bread", "bakery", "bake", "baker", "baking", "bak", "loaf", "croissant", "pastry", "cake", "bun"],
  ["plant", "garden", "leaf", "leave", "flower", "pot", "succulent", "monstera", "fern"],
  ["coffee", "cafe", "espresso", "barista", "latte"],
  ["food", "restaurant", "dish", "menu", "chef", "kitchen", "meal", "dinner", "lunch", "brunch"],
  ["dog", "puppy", "canine", "pup"],
  ["cat", "kitten", "feline"],
  ["house", "home", "interior", "living", "room", "apartment"],
  ["car", "auto", "automobile", "vehicle", "garage", "engine"],
  ["photo", "photography", "camera", "portrait"],
  ["salon", "spa", "beauty", "barber", "nail", "hair", "haircut"],
  ["clean", "cleaning", "maid", "housekeeping"],
  ["tutor", "school", "education", "lesson", "teach", "student", "class"],
  ["law", "legal", "attorney", "lawyer"],
  ["florist", "bouquet", "rose"],
  ["book", "library", "read", "novel"],
];
/** True when the haystack names the query word itself or a word from
 *  the same concept group. */
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A whole word (with a plain inflection), never a substring: "car" is
 *  not in "carpet", "cat" not in "category", "pot" not in "spot". */
const hasWord = (haystack: string, word: string): boolean =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?:s|es|ed|ing|er|ers|ery|ist|ists)?(?![\\p{L}\\p{N}])`, "u").test(haystack);
const covers = (haystack: string, word: string): boolean => {
  if (hasWord(haystack, word)) return true;
  const group = CONCEPTS.find((g) => g.includes(word));
  return group ? group.some((mate) => hasWord(haystack, mate)) : false;
};

/** Evidence score for a candidate that already passed the strict gate
 *  (higher = more on-topic): each query word the TITLE names outweighs a
 *  tag-only agreement, the whole phrase in the title is the strongest
 *  signal, and a title that names every discriminating word beats one
 *  that names a single word. Used to order a pool, never to admit. */
export function photoRelevanceScore(title: string, tags: string[], query: string): number {
  const words = queryWords(query);
  if (!words.length) return 0;
  const t = title.toLowerCase();
  const tagHay = tags.join(" ").toLowerCase();
  const exact = words.filter((w) => hasWord(t, w)).length;
  const viaConcept = words.filter((w) => covers(t, w)).length - exact;
  const tagHits = words.filter((w) => !covers(t, w) && covers(tagHay, w)).length;
  const phrase = query.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  let score = exact * 4 + viaConcept * 2 + tagHits;
  if (phrase.includes(" ") && t.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").includes(phrase)) score += 6;
  if (exact + viaConcept === words.length) score += 3;
  return score;
}

/** Order a vetted pool best evidence first (stable). Callers rotate only
 *  inside the top tier, so variety never trades away relevance. */
export function rankPool<T extends { title?: string; tags?: string[] }>(pool: T[], query: string): T[] {
  return pool
    .map((p, i) => ({ p, i, s: photoRelevanceScore(p.title ?? "", p.tags ?? [], query) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.p);
}
/** The leading run of a ranked pool that ties the best score. */
export function topTier<T extends { title?: string; tags?: string[] }>(ranked: T[], query: string): { top: T[]; rest: T[] } {
  if (!ranked.length) return { top: [], rest: [] };
  const best = photoRelevanceScore(ranked[0]!.title ?? "", ranked[0]!.tags ?? [], query);
  const n = ranked.findIndex((p) => photoRelevanceScore(p.title ?? "", p.tags ?? [], query) < best);
  const cut = n === -1 ? ranked.length : n;
  return { top: ranked.slice(0, cut), rest: ranked.slice(cut) };
}

/** Strict topicality (live 2026-12-03): a bakery hero shipped a Swiss
 *  train station because the old rule accepted a match on tags alone —
 *  the station photo was tagged with the industry word while its title
 *  said nothing about a bakery. The title is what the photo is *of*;
 *  tags are what someone filed it under. So the title must name the
 *  subject: at least two meaningful query words in the title, or one
 *  title word backed by a *different* word in the tags, or — for a
 *  one-word query — that word in the title. A title with no query word
 *  at all never passes, however the tags read. Words that name the
 *  same thing (mechanic = repair, wheel = bicycle) count as the word. */
export function photoTitleMatchesStrict(title: string, tags: string[], query: string): boolean {
  const words = queryWords(query);
  // A query with no meaningful word at all ("close-up of") names
  // nothing about the business, so nothing can match it topically —
  // the old rule's "no words means pass" is how the foot photo shipped.
  if (!words.length) return false;
  const titleLower = title.toLowerCase();
  const titleHits = words.filter((w) => covers(titleLower, w));
  if (titleHits.length >= 2) return true;
  if (words.length === 1 && titleHits.length === 1) return true;
  if (titleHits.length === 1) {
    const tagHay = tags.join(" ").toLowerCase();
    const distinctTagHits = words.filter((w) => !titleHits.includes(w) && covers(tagHay, w));
    return distinctTagHits.length >= 1;
  }
  return false;
}

const httpsUrl = (v: unknown, max = 600): string | null => {
  if (typeof v !== "string" || v.length > max) return null;
  try { const u = new URL(v); return u.protocol === "https:" ? u.toString() : null; } catch { return null; }
};
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Accepts only well-formed photo (https, with creator and licence) or art data; anything else is dropped. */
export function cleanImage(raw: unknown): PlanImage | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.kind === "art") {
    const motif = ART_MOTIFS.find((m) => m === o.motif);
    return motif ? { kind: "art", motif, seed: Number.isFinite(o.seed) ? Math.abs(Math.trunc(o.seed as number)) % 1000 : 0 } : null;
  }
  if (o.kind !== "photo") return null;
  const url = httpsUrl(o.url), thumbUrl = httpsUrl(o.thumbUrl) ?? url, sourceUrl = httpsUrl(o.sourceUrl);
  const creator = text(o.creator, 120), license = text(o.license, 20).toLowerCase();
  if (!url || !thumbUrl || !sourceUrl || !creator || !license) return null;
  return {
    kind: "photo", source: o.source === "commons" ? "commons" : "openverse", url, thumbUrl, sourceUrl, creator, license,
    alt: text(o.alt, 160), title: text(o.title, 160), creatorUrl: httpsUrl(o.creatorUrl),
    licenseVersion: text(o.licenseVersion, 10) || null, licenseUrl: httpsUrl(o.licenseUrl),
    tags: Array.isArray(o.tags) ? o.tags.map((t) => String(t)).filter(Boolean).slice(0, 20) : undefined,
  };
}

/** Licences that permit commercial use and adaptation without a share-alike duty on the site. */
export const ALLOWED_LICENSES = ["cc0", "pdm", "by"] as const;

export const creditLine = (p: PhotoImage) =>
  `${p.title ? `“${p.title}” ` : "Photo "}by ${p.creator} · ${p.license.toUpperCase()}${p.licenseVersion ? ` ${p.licenseVersion}` : ""}`;

const MOTIF_BY_WORD: Array<[RegExp, ArtImage["motif"]]> = [
  [/bike|bicycle|wheel|cycle|repair|tire|tyre/i, "wheel"],
  [/water|sea|surf|swim|pool|coast/i, "waves"],
  [/mountain|hike|climb|outdoor/i, "peaks"],
  [/cafe|food|bak|restaurant|table|menu/i, "rings"],
];
export const artFor = (query: string, n: number): ArtImage => ({
  kind: "art", motif: MOTIF_BY_WORD.find(([re]) => re.test(query))?.[1] ?? ART_MOTIFS[n % ART_MOTIFS.length]!, seed: n,
});
