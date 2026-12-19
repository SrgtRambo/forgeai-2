// Openverse photo lookup. Bounded and cached:
// at most MAX_LOOKUPS photo slots per generation, one in-flight at a
// time, an isolate-wide minimum gap between calls, and a cache of
// results by query. 10 slots, not 8: a store needs 8 product slots on
// its own, and the gallery still deserves a lookup after them (at 8 the
// store's portfolio item starved, its tile was dropped, and the section
// shipped as an empty shell — live 2026-12-03). Only licences that allow
// commercial use and adaptation are requested, and a candidate is
// accepted only after its image URL actually loads. One find() call is
// one slot even when it retries a too-specific query with shorter
// prefixes (see below).
// A 429 is retried once, honouring Retry-After (capped at 10s), because
// a shared serverless egress can exhaust Openverse's anonymous quota.
// lastStatus() reports the last failure mode for the 422 diagnostics:
// the live failure is invisible from outside, so a failed generation
// must name its cause (search status, 0 results, thumbnails failing
// to load, budget exhausted) instead of the generic "no usable photo".
// When every Openverse attempt for a slot fails, the finder falls back
// to Wikimedia Commons (src/lib/commons.server.ts) — a different host
// with its own quota — before giving up on the slot.
// Registered key: with OPENVERSE_CLIENT_ID / OPENVERSE_CLIENT_SECRET
// in Foundable Secrets, searches authenticate (100/min, 25,000/day)
// instead of the anonymous quota (20/min, 200/day shared by the whole
// egress) that kept 429ing generations. The bearer token is fetched
// once per isolate and cached until shortly before expiry; any failure
// falls back to anonymous, so a missing or broken key never breaks
// generation.
import { ALLOWED_LICENSES, cleanImage, photoTitleMatchesStrict, rankPool, topTier, type PhotoImage } from "./site-images";
import { commonsQueryVariants, searchCommons } from "./commons.server";
import { meanLuminance } from "./photo-luminance.server";

/** Below this mean luminance a photo is too dark to lead a store or a
 *  hero (R10): the plant-shop hero was a dark monochrome monstera
 *  close-up at 43/255. Bright candidates in the same pools measure
 *  80-177; 60 sits in the gap. */
export const HERO_MIN_LUMINANCE = 60;

export const OPENVERSE_URL = "https://api.openverse.org/v1/images/";
const OPENVERSE_TOKEN_URL = "https://api.openverse.org/v1/auth_tokens/token/";
// 8 photo slots per generation: the hero takes 1, and a model-written
// gallery can carry 7 items — at 6, the last gallery tile always fell
// back to art (live 2026-12-02: the bakery's seventh gallery photo
// never got a lookup, so the preview showed an art tile where a photo
// was promised). The synthesis caps at 5, so 8 covers every gallery
// the generator can produce with one slot to spare.
export const MAX_LOOKUPS = 10;
const MIN_GAP_MS = 400;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 200;
// Bump when the relevance rule in toPhoto changes: a cache hit returns
// the photos stored under the rule live when they were cached, without
// re-filtering — a stale entry keeps serving a photo the current rule
// rejects. (Live 2026-11-29: the beetle, cached under the old any-word
// rule for the "Wheel trueing" query, kept coming back after the strict
// rule shipped, because the same query hit the same isolate's cache.
// Bumped to 4 when a generic anchor stopped passing alone ("close"
// in "close-up of" let a foot photo through for "Wheel trueing",
// live 2026-12-01) — a v3 entry can still hold it, cached under a
// query like "close-up of a bicycle wheel being trued".)
// Bumped to 5 (2026-12-03): the title must name the subject — a tags-only
// match let a train station ship as a bakery hero.
const CACHE_VERSION = 6;
const cache = new Map<string, { at: number; photos: PhotoImage[] }>();

/** Cache keys carry the rule version (see CACHE_VERSION): entries
 *  written under an older version are never read back. */
export const openverseCacheKey = (attempt: string) => `${CACHE_VERSION}:${attempt}`;
let lastCall = 0;
/** Cached bearer token, refreshed shortly before expiry; null while
 *  no token has been fetched (or the last fetch failed). */
let tokenCache: { token: string; expiresAt: number } | null = null;
let tokenInflight: Promise<string | null> | null = null;
export const resetOpenverseCache = () => { cache.clear(); lastCall = 0; tokenCache = null; tokenInflight = null; };

/** Photos recent generations shipped, newest first (R9): rotation
 *  varies the pick only when a pool holds more than one usable photo —
 *  a query whose pool has exactly one photo ("rebuilt commuter
 *  bicycle" had one, a Commons fallback) hands both twins the same
 *  file no matter the rotation. So a photo a recent generation used is
 *  skipped outright, and the finder falls through to the next rung
 *  (a broader query with a bigger pool) instead of re-shipping it.
 *  Isolate-wide, like the cache — two different users' sites should
 *  not be twins either. Bounded at 200 (about 20 generations); older
 *  photos become available again. In-memory only, so a restart
 *  forgets it — that only ever weakens the check. */
const RECENT_PHOTO_LIMIT = 200;
const recentPhotos = new Map<string, 1>();
function recordRecentPhoto(url: string): void {
  recentPhotos.delete(url);
  recentPhotos.set(url, 1);
  if (recentPhotos.size > RECENT_PHOTO_LIMIT) {
    recentPhotos.delete(recentPhotos.keys().next().value!);
  }
}
export const resetRecentPhotos = () => { recentPhotos.clear(); };

/** A bearer token for the registered Openverse key, or null for
 *  anonymous access. One in-flight fetch is shared; the token is
 *  cached until 5 minutes before expiry. Never throws. */
async function openverseToken(f: Fetch): Promise<string | null> {
  const id = process.env.OPENVERSE_CLIENT_ID;
  const secret = process.env.OPENVERSE_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (tokenCache && Date.now() < tokenCache.expiresAt) return tokenCache.token;
  if (tokenInflight) return tokenInflight;
  tokenInflight = (async () => {
    try {
      const res = await f(OPENVERSE_TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "ForgeAI-Studio/1.0" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
      if (typeof data.access_token !== "string" || !data.access_token) return null;
      const ttl = Math.max(60, (typeof data.expires_in === "number" ? data.expires_in : 86400) - 300) * 1000;
      tokenCache = { token: data.access_token, expiresAt: Date.now() + ttl };
      return tokenCache.token;
    } catch {
      return null;
    } finally {
      tokenInflight = null;
    }
  })();
  return tokenInflight;
}

type Fetch = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function toPhoto(r: Record<string, unknown>, alt: string): PhotoImage | null {
  const license = String(r.license ?? "").toLowerCase();
  if (!(ALLOWED_LICENSES as readonly string[]).includes(license)) return null;
  if (r.mature === true) return null;
  // Relevance (strict, 2026-12-03): the TITLE must name the business —
  // a tags-only match shipped a train station as a bakery hero. See
  // photoTitleMatchesStrict in site-images.ts.
  const tags = Array.isArray(r.tags) ? r.tags.map((t) => String((t as { name?: unknown })?.name ?? "")) : [];
  const title = String(r.title ?? "");
  if (!photoTitleMatchesStrict(title, tags, alt)) return null;
  // Alt text is the photo's real title, not the search query: the query
  // hid the station photo from the gate, the preview and screen readers
  // (the alt said "bakery counter" over a station). A filename-like
  // title falls back to the query.
  const realTitle = title.trim();
  const titleIsFilename = /^(IMG|DSC|PXL|DSCN|IMG_)\d/i.test(realTitle) || /\.(jpe?g|png|heic)$/i.test(realTitle);
  const photoAlt = realTitle && !titleIsFilename ? realTitle : alt;
  const img = cleanImage({
    kind: "photo", source: "openverse", url: r.url, thumbUrl: r.thumbnail ?? r.url, alt: photoAlt, title: r.title,
    creator: r.creator, creatorUrl: r.creator_url, license, licenseVersion: r.license_version,
    licenseUrl: r.license_url, sourceUrl: r.foreign_landing_url, tags,
  });
  return img?.kind === "photo" ? img : null;
}

export async function imageLoads(url: string, f: Fetch): Promise<boolean> {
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

/** A thumbnail fetch that also measures brightness (R10). With no floor
 *  this is just the load check above. With a floor, the whole thumbnail
 *  is downloaded (size-capped) and its mean luminance measured with the
 *  dependency-free estimator — a candidate below the floor is too dark
 *  to lead a hero or a store, so it is skipped, not shipped. A photo
 *  whose brightness cannot be measured (progressive JPEG, an exotic
 *  format, a truncated file) is accepted: the check fails open, so a
 *  parse failure can never block a generation that has no other
 *  problem. Returns `{ loads, tooDark }`. */
export async function checkPhotoBrightness(
  url: string,
  f: Fetch,
  minLuminance?: number,
): Promise<{ loads: boolean; tooDark: boolean }> {
  if (minLuminance === undefined) {
    return { loads: await imageLoads(url, f), tooDark: false };
  }
  try {
    const res = await f(url, {
      method: "GET",
      headers: { "user-agent": "ForgeAI-Studio/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok || !/^image\//i.test(res.headers.get("content-type") ?? "")) {
      void res.body?.cancel().catch(() => {});
      return { loads: false, tooDark: false };
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > 2 * 1024 * 1024) return { loads: false, tooDark: false };
    const luminance = meanLuminance(buf);
    return { loads: true, tooDark: luminance !== null && luminance < minLuminance };
  } catch {
    return { loads: false, tooDark: false };
  }
}

/** Rotate a candidate pool by `n` positions (R9): the finder cache is
 *  isolate-wide and keyed by query, and it always returned the pool in
 *  the same order — so two generations of the same business type picked
 *  the same first photo and shipped byte-identical images. Rotating by
 *  the generation seed (plus the slot) makes each generation start at a
 *  different photo in the same pool, with no extra API calls. */
export function rotatePool<T>(pool: T[], rotateBy: number): T[] {
  return rotatePoolRaw(pool, rotateBy);
}
/** Rank a vetted pool by evidence for `query`, then rotate only within the
 *  best-scoring tier — so rotation varies picks among equally good photos
 *  and a weaker generic match is only reached after the specific ones. */
export function rankedRotation<T extends { title?: string; tags?: string[] }>(pool: T[], query: string, rotateBy: number | undefined): T[] {
  const { top, rest } = topTier(rankPool(pool, query), query);
  return [...(rotateBy !== undefined ? rotatePoolRaw(top, rotateBy) : top), ...rest];
}
function rotatePoolRaw<T>(pool: T[], rotateBy: number): T[] {
  if (pool.length <= 1) return pool;
  const rot = ((rotateBy % pool.length) + pool.length) % pool.length;
  return [...pool.slice(rot), ...pool.slice(0, rot)];
}

export interface PhotoFinder {
  /** Search `query`; only return a photo whose title names
   *  `validateQuery` (default: the query itself) — see find() below.
   *  `opts.rotateBy` starts the candidate pool at a different photo
   *  per generation (R9); `opts.minLuminance` rejects photos darker
   *  than the floor (R10). */
  find: (query: string, validateQuery?: string, opts?: { rotateBy?: number; minLuminance?: number }) => Promise<PhotoImage | null>;
  used: () => number;
  /** `lookups used/total; <last failure>` — the 422 diagnostics carry this. */
  lastStatus: () => string;
}

/** Retry-After in ms, capped at 60s; a bare number is seconds, an HTTP date is parsed. */
function retryAfterMs(header: string | null): number {
  if (!header) return 1000;
  const n = Number(header);
  if (Number.isFinite(n)) return Math.max(0, Math.min(n, 60)) * 1000;
  const t = Date.parse(header);
  return Number.isFinite(t) ? Math.max(0, Math.min(t - Date.now(), 60000)) : 1000;
}

/** One Openverse search, retried once on 429 (honouring Retry-After, capped
 *  at 10s) and once on 5xx / network errors. Never throws. A token, when
 *  given, is sent as a Bearer header — the search endpoint is the
 *  rate-limited one; thumbnail loads go to the image hosts, not the API,
 *  so they never carry the token. */
async function searchWithRetry(
  url: string,
  f: Fetch,
  token: string | null = null,
): Promise<{ res: Response | null; status: string }> {
  let last = "search error";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await f(url, {
        headers: {
          accept: "application/json",
          "user-agent": "ForgeAI-Studio/1.0",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 429) {
        last = "search 429";
        if (attempt === 0) {
          await sleep(Math.min(retryAfterMs(res.headers.get("retry-after")), 10000));
          continue;
        }
        return { res, status: `${last} (retried)` };
      }
      if (!res.ok) {
        last = `search ${res.status}`;
        if (res.status >= 500 && attempt === 0) {
          await sleep(1000);
          continue;
        }
        return { res, status: last };
      }
      return { res, status: "search 200" };
    } catch (e) {
      last = `search error: ${e instanceof Error ? e.name : "fetch failed"}`;
      if (attempt === 0) {
        await sleep(1000);
        continue;
      }
      return { res: null, status: last };
    }
  }
  return { res: null, status: last };
}

/** One finder per generation: it never reuses a photo and stops after MAX_LOOKUPS photo slots. */
export function photoFinder(f: Fetch = (i, o) => globalThis.fetch(i, o)): PhotoFinder {
  let lookups = 0;
  let status = "no lookup yet";
  const taken = new Set<string>();
  return {
    used: () => lookups,
    lastStatus: () => `lookups ${lookups}/${MAX_LOOKUPS}; ${status}`,
    /** Search `query`; a photo is only returned when its title names
     *  `validateQuery` (default: the query itself). The search string is
     *  often qualified ("Plant shop fiddle leaf fig…") or shortened to
     *  a rung ("winter") to get results at all — the validation query is
     *  the subject the plan actually asked for, and it is what the
     *  quality gate checks, so the finder must judge by it too.
     *  `opts.rotateBy` rotates the candidate pool per generation (R9:
     *  twins shared byte-identical photos because the pool order never
     *  changed); `opts.minLuminance` rejects photos darker than the
     *  floor (R10: a dark close-up must not lead a hero or a store). */
    async find(query, validateQuery?: string, opts?: { rotateBy?: number; minLuminance?: number }) {
      const q = query.replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!q) return null;
      // The subject as written in the plan, before any industry
      // qualification or rung shortening: this is the query the gate
      // checks the attached photo against.
      const vq = (validateQuery ?? q).replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80) || q;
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
      //
      // Shorten toward the SUBJECT, not the industry: the search
      // string is often industry-qualified ("Plant shop fiddle leaf
      // fig…"), so its first two words are the industry and their
      // pools are generic photos that can never pass validation
      // against the subject — the fiddle-leaf lookup degraded to
      // "Plant shop" / "Plant", found only a flower-shop photo, and
      // returned nothing (live 2026-12-03). The validation query's
      // own prefixes ("fiddle leaf fig…", "fiddle leaf", "fiddle")
      // are the pools that hold the photo asked for.
      const vwords = vq.split(" ");
      const attempts = [...new Set([q, vq, vwords.slice(0, 2).join(" "), vwords[0]!])].filter(Boolean);
      let charged = false;
      // Candidates rejected by the brightness floor across all rungs:
      // the Commons fallback overwrites `status`, so without this the
      // 422 diagnostics would lose the real cause ("the photos exist,
      // they are just dark") behind "commons: 0 usable results".
      let darkTotal = 0;
      for (const attempt of attempts) {
        let hit = cache.get(openverseCacheKey(attempt));
        if (!hit || Date.now() - hit.at > CACHE_TTL_MS) {
          if (lookups >= MAX_LOOKUPS) {
            // Keep the more informative failure from the previous slot
            // when there is one: "budget exhausted" alone hides whether
            // the sources 429'd, returned nothing, or failed to load.
            if (status === "ok" || status === "ok (commons)" || status === "no lookup yet") status = "lookup budget exhausted";
            return null;
          }
          if (!charged) { lookups += 1; charged = true; }
          const wait = lastCall + MIN_GAP_MS - Date.now();
          if (wait > 0) await sleep(wait);
          lastCall = Date.now();
          const params = new URLSearchParams({ q: attempt, license_type: "commercial,modification", category: "photograph", mature: "false", page_size: "6" });
          const token = await openverseToken(f);
          const { res, status: searchStatus } = await searchWithRetry(`${OPENVERSE_URL}?${params}`, f, token);
          if (!res || !res.ok) {
            status = `${searchStatus} for '${attempt}'`;
            continue;
          }
          let data: { results?: Array<Record<string, unknown>> };
          try {
            data = (await res.json()) as { results?: Array<Record<string, unknown>> };
          } catch {
            status = `bad json for '${attempt}'`;
            continue;
          }
          const photos = (data.results ?? []).flatMap((r) => { const p = toPhoto(r, attempt); return p ? [p] : []; });
          if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
          hit = { at: Date.now(), photos };
          cache.set(openverseCacheKey(attempt), hit);
        }
        if (hit.photos.length === 0) {
          status = `0 usable results for '${attempt}'`;
          continue;
        }
        let tried = 0;
        let dark = 0;
        // Rotate the cached pool per generation (R9): the same query
        // always returned the same first photo, so twins shipped
        // byte-identical images. The rotation is per slot, so two slots
        // in one generation also start at different photos.
        const pool = rankedRotation(hit.photos, vq, opts?.rotateBy);
        for (const p of pool) {
          // R9: a photo a recent generation shipped is skipped outright
          // — rotation alone cannot vary a one-photo pool.
          if (taken.has(p.url) || recentPhotos.has(p.url)) continue;
          // The rung is only a search device: the photo must name the
          // ORIGINAL query, not the shortened rung it was found under.
          // A rooftop photo passes "winter" but is not a photo of a
          // "winter commuter bicycle" — the gate checks the original
          // query, so the finder must too, or the two disagree and an
          // off-topic photo ships on a draft the gate already failed
          // (live 2026-12-03: Copenhagen rooftop for a winter bike).
          if (!photoTitleMatchesStrict(p.title ?? "", p.tags ?? [], vq)) continue;
          tried += 1;
          const check = await checkPhotoBrightness(p.thumbUrl, f, opts?.minLuminance);
          if (!check.loads) continue;
          if (check.tooDark) { dark += 1; continue; }
          taken.add(p.url); recordRecentPhoto(p.url); status = "ok"; return p;
        }
        // Every candidate failed to load (or was already taken): the
        // shorter prefix is a different pool, so try it.
        status = dark > 0
          ? `all ${tried} candidate(s) failed to load or were below the brightness floor for '${attempt}'`
          : `all ${tried} candidate(s) failed to load for '${attempt}'`;
        darkTotal += dark;
        continue;
      }
      // Openverse failed every prefix for this slot — usually a 429 on
      // the shared egress. Fall back to Wikimedia Commons (a different
      // host with its own quota) before giving up on the slot. Commons
      // gets simplified queries derived from the VALIDATION query (the
      // subject), not the qualified search string: a natural-language
      // query ("Bakery rustic sourdough loaf on a wooden board")
      // matches nothing on Commons verbatim, while its item pair
      // ("sourdough loaf") matches real photo titles. At
      // most 3 Commons searches per slot, same budget as the ladder
      // it replaces. Skipping the middle rung was why a generation
      // failed closed with all 6 lookups exhausted even though
      // Commons had usable photos.
      for (const attempt of commonsQueryVariants(vq)) {
        let candidates: PhotoImage[];
        try {
          candidates = await searchCommons(attempt, f);
        } catch (e) {
          status = `${e instanceof Error ? e.message : "commons error"} for '${attempt}'`;
          continue;
        }
        if (candidates.length === 0) {
          status = `commons: 0 usable results for '${attempt}'`;
          continue;
        }
        let found: PhotoImage | null = null;
        // Same rotation as the Openverse path (R9): a Commons pool
        // searched twice in one generation must not return the same
        // first photo both times.
        const commonsPool = rankedRotation(candidates, vq, opts?.rotateBy);
        for (const p of commonsPool) {
          // Same recent-photo skip as the Openverse path (R9).
          if (taken.has(p.url) || recentPhotos.has(p.url)) continue;
          // Same rule as the Openverse path: the photo must name the
          // original query, not the Commons variant it was found under.
          if (!photoTitleMatchesStrict(p.title ?? "", p.tags ?? [], vq)) continue;
          const check = await checkPhotoBrightness(p.thumbUrl, f, opts?.minLuminance);
          if (check.loads && !check.tooDark) { found = p; break; }
        }
        if (found) { taken.add(found.url); recordRecentPhoto(found.url); status = "ok (commons)"; return found; }
        status = `commons: candidates failed to load for '${attempt}'`;
      }
      if (darkTotal > 0) status += `; ${darkTotal} candidate(s) below the brightness floor`;
      return null;
    },
  };
}
