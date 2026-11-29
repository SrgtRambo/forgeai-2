// Openverse photo lookup (anonymous API, no key). Bounded and cached:
// at most MAX_LOOKUPS photo slots per generation, one in-flight at a
// time, an isolate-wide minimum gap between calls, and a cache of
// results by query. Only licences that allow commercial use and
// adaptation are requested, and a candidate is accepted only after its
// image URL actually loads. One find() call is one slot even when it
// retries a too-specific query with shorter prefixes (see below).
import { ALLOWED_LICENSES, cleanImage, type PhotoImage } from "./site-images";

export const OPENVERSE_URL = "https://api.openverse.org/v1/images/";
export const MAX_LOOKUPS = 6;
const MIN_GAP_MS = 400;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 200;
const cache = new Map<string, { at: number; photos: PhotoImage[] }>();
let lastCall = 0;
export const resetOpenverseCache = () => { cache.clear(); lastCall = 0; };

type Fetch = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function toPhoto(r: Record<string, unknown>, alt: string): PhotoImage | null {
  const license = String(r.license ?? "").toLowerCase();
  if (!(ALLOWED_LICENSES as readonly string[]).includes(license)) return null;
  if (r.mature === true) return null;
  // Relevance: the title or a tag must share a meaningful word with the query.
  const words = alt.toLowerCase().split(/\s+/).filter((w) => w.length >= 4).map((w) => w.replace(/(ing|es|s)$/, ""));
  const tags = Array.isArray(r.tags) ? r.tags.map((t) => String((t as { name?: unknown })?.name ?? "")) : [];
  const hay = `${String(r.title ?? "")} ${tags.join(" ")}`.toLowerCase();
  if (words.length && !words.some((w) => w.length >= 3 && hay.includes(w))) return null;
  const img = cleanImage({
    kind: "photo", source: "openverse", url: r.url, thumbUrl: r.thumbnail ?? r.url, alt, title: r.title,
    creator: r.creator, creatorUrl: r.creator_url, license, licenseVersion: r.license_version,
    licenseUrl: r.license_url, sourceUrl: r.foreign_landing_url,
  });
  return img?.kind === "photo" ? img : null;
}

async function imageLoads(url: string, f: Fetch): Promise<boolean> {
  try {
    // Openverse's thumbnail endpoint 403s requests with no User-Agent
    // (verified live 2026-11-29: a bare Range GET 403s, the same request
    // with any UA returns 206) — without this header every candidate is
    // rejected and generation fails closed with no photos at all.
    const res = await f(url, { method: "GET", headers: { range: "bytes=0-0", "user-agent": "ForgeAI-Studio/1.0" }, signal: AbortSignal.timeout(6000) });
    const ok = res.ok && /^image\//i.test(res.headers.get("content-type") ?? "");
    void res.body?.cancel().catch(() => {});
    return ok;
  } catch { return false; }
}

export interface PhotoFinder { find: (query: string) => Promise<PhotoImage | null>; used: () => number }

/** One finder per generation: it never reuses a photo and stops after MAX_LOOKUPS photo slots. */
export function photoFinder(f: Fetch = (i, o) => globalThis.fetch(i, o)): PhotoFinder {
  let lookups = 0;
  const taken = new Set<string>();
  return {
    used: () => lookups,
    async find(query) {
      const q = query.replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!q) return null;
      // Openverse matches long queries almost literally, so a
      // four-word model query ("bicycle repair shop workbench") often
      // returns nothing while its first two words return plenty. Retry
      // inside this one lookup slot with shorter prefixes — full query,
      // first two words, first word — so a specific query degrades to
      // a general one instead of a photo-less site. A shorter query is
      // tried whenever the longer one produced no usable photo at all:
      // no results, an API error, or every candidate failing to load —
      // each prefix returns a different pool, so a broader search can
      // succeed where the narrower one could not. Cached queries stay
      // free; only the first fresh search in a call charges the slot.
      const words = q.split(" ");
      const attempts = [...new Set([q, words.slice(0, 2).join(" "), words[0]!])].filter(Boolean);
      let charged = false;
      for (const attempt of attempts) {
        let hit = cache.get(attempt);
        if (!hit || Date.now() - hit.at > CACHE_TTL_MS) {
          if (lookups >= MAX_LOOKUPS) return null;
          if (!charged) { lookups += 1; charged = true; }
          const wait = lastCall + MIN_GAP_MS - Date.now();
          if (wait > 0) await sleep(wait);
          lastCall = Date.now();
          const params = new URLSearchParams({ q: attempt, license_type: "commercial,modification", category: "photograph", mature: "false", page_size: "10" });
          try {
            const res = await f(`${OPENVERSE_URL}?${params}`, { headers: { accept: "application/json", "user-agent": "ForgeAI-Studio/1.0" }, signal: AbortSignal.timeout(8000) });
            if (!res.ok) continue; // 429 and errors are not cached: the next, shorter attempt may succeed
            const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
            const photos = (data.results ?? []).flatMap((r) => { const p = toPhoto(r, attempt); return p ? [p] : []; });
            if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
            hit = { at: Date.now(), photos };
            cache.set(attempt, hit);
          } catch { continue; }
        }
        if (hit.photos.length === 0) continue;
        for (const p of hit.photos) {
          if (taken.has(p.url)) continue;
          if (await imageLoads(p.thumbUrl, f)) { taken.add(p.url); return p; }
        }
        // Every candidate failed to load (or was already taken): the
        // shorter prefix is a different pool, so try it.
        continue;
      }
      return null;
    },
  };
}
