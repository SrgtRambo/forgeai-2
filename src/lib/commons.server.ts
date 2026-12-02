// Wikimedia Commons photo lookup (anonymous API, no key) — the fallback
// when Openverse rate-limits the server: Openverse's anonymous quota is
// shared by the whole serverless egress, so a 429 there can persist for
// hours, while Commons is a different host with its own generous limits.
// Mirrors backend/src/images/commons.js (same endpoint, params and UA);
// the generation finder calls searchCommons only after every Openverse
// attempt for a slot has failed. Licences are mapped onto the same
// ALLOWED_LICENSES as Openverse (cc0 / pdm / by) — BY-SA is excluded,
// since a share-alike duty on the generated site is not acceptable.
import { ALLOWED_LICENSES, cleanImage, photoTitleMatches, type PhotoImage } from "./site-images";

export const COMMONS_URL = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT = "ForgeAI/1.0 (website generator; commons image search)";

type Fetch = typeof fetch;

/** Map a Commons LicenseShortName onto an allowed licence, or null to skip. */
export function commonsLicense(shortName: string): { license: string; version: string | null } | null {
  const s = shortName.trim();
  const by = /^CC BY (\d+(?:\.\d+)?)/i.exec(s);
  if (by && !/BY-SA/i.test(s)) return { license: "by", version: by[1]! };
  if (/^CC0/i.test(s)) return { license: "cc0", version: "1.0" };
  if (/public domain/i.test(s)) return { license: "pdm", version: null };
  return null;
}

function cleanTitle(raw: string): string {
  return raw.replace(/^File:/i, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ").trim();
}

// Words that carry no subject: articles, prepositions, conjunctions.
// They are dropped before deriving Commons queries — and a preposition
// also ends the head phrase, since the scene after it ("on a wooden
// board") never matches a photo title.
const FILLER_WORDS = new Set([
  "a", "an", "the", "on", "in", "of", "with", "for", "and", "or", "to", "at",
  "by", "from", "near", "over", "under", "against", "between", "into", "upon",
  "behind", "beside", "next", "per", "via", "is", "are", "was", "were", "be",
  "been", "being", "its", "it", "this", "that", "these", "those", "as",
]);
const PREPOSITIONS = new Set([
  "on", "in", "of", "with", "for", "at", "by", "from", "near", "over", "under",
  "against", "between", "into", "upon", "behind", "beside", "next", "to",
]);
// Style adjectives that narrow a search without naming the subject:
// "rustic sourdough loaf" matches nothing Commons titles, "sourdough
// loaf" does. Dropping them only broadens recall; the relevance check
// in searchCommons still guards the title.
const DECORATIVE_WORDS = new Set([
  "rustic", "beautiful", "stunning", "gorgeous", "charming", "cozy", "elegant",
  "lovely", "vibrant", "colourful", "colorful", "classic", "artisan",
  "homemade", "handmade",
]);
// A head phrase starting with one of these says nothing about the
// business ("close-up of ...") — fall back to the full content words.
const GENERIC_HEAD_WORDS = new Set([
  "close", "closeup", "view", "photo", "image", "picture", "shot", "scene",
  "detail", "background", "portrait", "landscape", "isolated",
]);

/** Simplified Commons queries for one photo slot, most specific to
 *  broadest — at most 3, so the per-slot lookup budget is unchanged.
 *  Natural-language model queries ("Bakery rustic sourdough loaf on a
 *  wooden board") match nothing on Commons verbatim, so the filler and
 *  scene words are stripped and the ladder runs from the most specific
 *  item pair to the anchor: ["sourdough loaf", "bakery sourdough",
 *  "bakery"]. A query with no preposition keeps its prefix structure
 *  too: "Bicycle repair Wheel trueing" becomes ["wheel trueing",
 *  "bicycle repair", "bicycle"] — the specific pair first, then the
 *  anchor pair where the repair-station photos live, then the anchor. */
export function commonsQueryVariants(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
  const content = words.filter((w) => !FILLER_WORDS.has(w));
  if (content.length === 0) return [];
  // Head phrase: words before the first preposition.
  const cut = words.findIndex((w) => PREPOSITIONS.has(w));
  let base = cut === -1 ? content : words.slice(0, cut).filter((w) => !FILLER_WORDS.has(w));
  if (base.length === 0 || GENERIC_HEAD_WORDS.has(base[0]!)) base = content;
  const core = base.filter((w) => !DECORATIVE_WORDS.has(w));
  if (core.length >= 2) base = core;
  const variants = [
    base.length >= 2 ? base.slice(-2).join(" ") : base[0]!,
    base.length >= 3 ? base.slice(0, 2).join(" ") : null,
    base[0]!,
  ].filter((v): v is string => Boolean(v));
  return [...new Set(variants)];
}

/** One Commons search: licensed, relevant candidates as PhotoImages.
 *  Throws on 429/5xx (the caller records the status); returns [] when
 *  the search itself succeeds but yields nothing usable. Candidates are
 *  NOT load-checked here — the caller checks the thumbnail loads. */
export async function searchCommons(query: string, f: Fetch = (i, o) => globalThis.fetch(i, o)): Promise<PhotoImage[]> {
  const q = query.replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!q) return [];
  const url = new URL(COMMONS_URL);
  url.searchParams.set("action", "query");
  url.searchParams.set("generator", "search");
  url.searchParams.set("gsrsearch", `${q} filetype:bitmap`);
  url.searchParams.set("gsrnamespace", "6");
  // 20 results, not 8: most Commons photos are BY-SA (excluded — see
  // commonsLicense), so only ~15% of a result page survives the licence
  // filter. The top 8 for "bicycle repair" are all BY-SA; the BY photos
  // sit at positions 12+.
  url.searchParams.set("gsrlimit", "20");
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url|size|mime|extmetadata");
  url.searchParams.set("iiurlwidth", "1600");
  url.searchParams.set("format", "json");
  const res = await f(url.toString(), {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    if (res.status === 429 || res.status >= 500) throw new Error(`commons ${res.status}`);
    return [];
  }
  let data: { query?: { pages?: Record<string, { title?: string; index?: number; imageinfo?: Array<Record<string, unknown>> }> } };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    return []; // a malformed Commons response is no results, not a crash
  }
  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const photos: PhotoImage[] = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0] as Record<string, unknown> | undefined;
    if (!info || !/image\/(jpeg|png)/.test(String(info.mime ?? ""))) continue;
    const meta = (info.extmetadata ?? {}) as Record<string, { value?: unknown }>;
    const mapped = commonsLicense(String(meta.LicenseShortName?.value ?? ""));
    if (!mapped || !(ALLOWED_LICENSES as readonly string[]).includes(mapped.license)) continue;
    const title = cleanTitle(String(page.title ?? ""));
    // Relevance: same rule as Openverse (photoTitleMatches) — the
    // title must contain the anchor word or two query words, so
    // "Brake Adjustment" cannot match railroad brakes.
    if (!photoTitleMatches(title, q)) continue;
    const img = cleanImage({
      kind: "photo", source: "commons",
      url: info.url, thumbUrl: info.thumburl ?? info.url, alt: q, title,
      creator: String(meta.Artist?.value ?? "").replace(/<[^>]*>/g, "").trim() || "Wikimedia Commons contributor",
      creatorUrl: null, license: mapped.license, licenseVersion: mapped.version,
      licenseUrl: meta.LicenseUrl?.value, sourceUrl: info.descriptionurl ?? info.url,
    });
    if (img?.kind === "photo") photos.push(img);
  }
  return photos;
}
