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
