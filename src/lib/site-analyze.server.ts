// "Improve my existing website": read a business's live site and turn it
// into grounded facts for a new Forge draft. Read-only by design: the
// fetch never sends credentials, never writes anything, and never touches
// the owner's live site — the new draft is a fresh Forge site built from
// the facts found here. Everything extracted is bounded so the brief
// stays inside the generation budget, and every improvement note is
// grounded in what was actually found (or not found) on the page.
//
// SSRF guard: only http(s), no localhost, and the host is resolved and
// every address checked against private/reserved ranges — including
// after each redirect, so a redirect to an internal address is blocked
// the same way as a direct one. A page with almost no extractable text
// (a JS-heavy shell) is reported as thin instead of guessed at.
import { lookup as dnsLookup } from "node:dns/promises";

export const ANALYZE_TIMEOUT_MS = 10_000;
export const ANALYZE_MAX_BYTES = 200 * 1024;
export const ANALYZE_MAX_REDIRECTS = 2;
export const ANALYZE_TEXT_MAX = 6000;
export const ANALYZE_THIN_TEXT_MIN = 200;
export const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export type AnalyzeErrorCode = "invalid_url" | "blocked" | "unreachable" | "not_html" | "thin";

export class SiteAnalyzeError extends Error {
  code: AnalyzeErrorCode;
  constructor(code: AnalyzeErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface SiteContact {
  emails: string[];
  phones: string[];
  addresses: string[];
}

export interface SiteAnalysis {
  /** Final URL after redirects. */
  url: string;
  businessName: string;
  title: string | null;
  description: string | null;
  headings: string[];
  nav: string[];
  /** Main visible text, truncated to ANALYZE_TEXT_MAX chars. */
  text: string;
  textLength: number;
  imageCount: number;
  imagesWithAlt: number;
  contact: SiteContact;
  hasCta: boolean;
  hasReviews: boolean;
  hasPrices: boolean;
  /** Rule-based improvements, grounded in what was (not) found. */
  improvements: string[];
  /** Compact grounded summary for the generation brief (<= ~1200 chars). */
  facts: string;
}

/** Private/reserved IPv4 ranges, checked by first octets. */
function isPrivateIpv4(octets: number[]): boolean {
  const a = octets[0] ?? 0;
  const b = octets[1] ?? 0;
  const c = octets[2] ?? 0;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 CGNAT
  if (a === 127) return true; // 127/8 loopback
  if (a === 169 && b === 254) return true; // 169.254/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (incl. 192.0.0.x)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 198 && b === 18) return true; // 198.18/15 benchmarking (b 18-19)
  if (a === 198 && b === 19) return true;
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113/24 TEST-NET-3
  if (a >= 224) return true; // 224/4 multicast, 240/4 reserved
  return false;
}

/** True for a private, loopback, link-local or otherwise reserved IP. */
export function isPrivateIp(ip: string): boolean {
  const h = ip.replace(/^\[|\]$/g, "").trim();
  // IPv4 dotted quad.
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return true;
    return isPrivateIpv4(octets);
  }
  // IPv4-mapped IPv6: ::ffff:127.0.0.1 and ::ffff:7f00:1.
  const mapped = h.match(/^::ffff:(.+)$/i);
  if (mapped) {
    const inner = mapped[1]!;
    if (inner.includes(".")) return isPrivateIp(inner);
    const hex = inner.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hex) {
      const n = (parseInt(hex[1]!, 16) << 16) | parseInt(hex[2]!, 16);
      return isPrivateIpv4([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
    }
    return true;
  }
  if (!h.includes(":")) return false;
  const lower = h.toLowerCase();
  if (lower === "::1" || lower === "::") return true; // loopback / unspecified
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // fc00::/7 unique-local
  if (
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  )
    return true; // fe80::/10 link-local
  if (lower.startsWith("ff")) return true; // ff00::/8 multicast
  return false;
}

/** http(s) only, no localhost. Returns the URL or null. Literal private
 *  IPs are rejected here; hostnames are resolved and checked at fetch time. */
export function parseSiteUrl(value: unknown): URL | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) return null;
  if (isPrivateIp(host)) return null;
  return url;
}

export interface AnalyzeDeps {
  fetch?: typeof fetch;
  /** Resolve a hostname to all its addresses. Injected in tests so no
   *  real DNS is ever needed there. */
  resolveHost?: (host: string) => Promise<string[]>;
}

const defaultResolveHost = async (host: string): Promise<string[]> => {
  const found = await dnsLookup(host, { all: true, verbatim: true });
  return found.map((r) => r.address);
};

/** Resolve the host and reject when any address is private/reserved.
 *  A hostname that is itself an IP literal is checked directly. */
async function assertPublicHost(
  url: URL,
  resolveHost: (host: string) => Promise<string[]>,
): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateIp(host)) {
    throw new SiteAnalyzeError(
      "blocked",
      "That address is private or internal — only public websites can be analyzed.",
    );
  }
  let addresses: string[];
  try {
    addresses = await resolveHost(host);
  } catch {
    throw new SiteAnalyzeError(
      "unreachable",
      "That website could not be reached — check the address and try again.",
    );
  }
  if (!addresses.length) {
    throw new SiteAnalyzeError(
      "unreachable",
      "That website could not be reached — check the address and try again.",
    );
  }
  if (addresses.some((a) => isPrivateIp(a))) {
    throw new SiteAnalyzeError(
      "blocked",
      "That address resolves to a private or internal address — only public websites can be analyzed.",
    );
  }
}

async function fetchCapped(f: typeof fetch, url: string): Promise<string> {
  const res = await f(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(ANALYZE_TIMEOUT_MS),
    headers: { "user-agent": BROWSER_USER_AGENT, accept: "text/html,application/xhtml+xml" },
  });
  // Redirects are followed by hand so each hop is re-validated by the
  // caller — fetch's automatic following would not re-check the target.
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location");
    if (location) {
      const err = new SiteAnalyzeError("unreachable", "Redirect");
      (err as SiteAnalyzeError & { redirectTo?: string }).redirectTo = location;
      throw err;
    }
    throw new SiteAnalyzeError("unreachable", `That website answered HTTP ${res.status}.`);
  }
  if (!res.ok) {
    throw new SiteAnalyzeError(
      "unreachable",
      `That website answered HTTP ${res.status} — check the address and try again.`,
    );
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType && !/text\/html/i.test(contentType)) {
    throw new SiteAnalyzeError(
      "not_html",
      "That link is not a web page — paste the address of the website itself, not a file or document.",
    );
  }
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    return text.slice(0, ANALYZE_MAX_BYTES);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    if (total >= ANALYZE_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c.subarray(0, Math.min(c.length, total - offset)), offset);
    offset += c.length;
  }
  return new TextDecoder().decode(buf);
}

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)));

const stripTags = (html: string) =>
  decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();

const first = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m ? stripTags(m[1] ?? "") || null : null;
};

/** The matched group as raw HTML (not stripped) — for the main-text
 *  pass, where nav/footer blocks are removed before stripping. */
const rawFirst = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m ? (m[1] ?? "") : null;
};

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\+?\(?\d[\d\s().-]{7,}\d/g;
const STREET_RE =
  /\b\d{1,5}\s+[\w\s.'-]{2,40}\b(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|way|court|ct|place|pl)\b/i;

/** Pure extraction from fetched HTML. No fetching, no DNS — unit-testable. */
export function extractSite(
  html: string,
  finalUrl: string,
): Omit<SiteAnalysis, "improvements" | "facts" | "businessName"> & { businessName: string } {
  const title = first(html, /<title[^>]*>([\s\S]*?)<\/title>/i)?.slice(0, 150) ?? null;
  const description =
    first(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    first(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const headings = [...html.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/gi)]
    .map((m) => stripTags(m[1] ?? "").slice(0, 120))
    .filter(Boolean)
    .filter((h, i, arr) => arr.indexOf(h) === i)
    .slice(0, 10);
  const nav = [...html.matchAll(/<nav[\s\S]*?<\/nav>/gi)]
    .flatMap((block) =>
      [...block[0].matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)].map((m) =>
        stripTags(m[1] ?? "").slice(0, 40),
      ),
    )
    .filter(Boolean)
    .filter((n, i, arr) => arr.indexOf(n) === i)
    .slice(0, 12);
  // Main text: the <main> element when there is one, else the body,
  // minus navigation and footer (menu and legal text are not the story).
  const mainHtml =
    rawFirst(html, /<main[^>]*>([\s\S]*?)<\/main>/i) ??
    rawFirst(html, /<body[^>]*>([\s\S]*?)<\/body>/i) ??
    html;
  const textSource = mainHtml
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ");
  const text = stripTags(textSource).slice(0, ANALYZE_TEXT_MAX);
  const imgTags = [...html.matchAll(/<img[^>]*>/gi)];
  const imagesWithAlt = imgTags.filter((t) => /alt=["'][^"']+["']/i.test(t[0])).length;
  const emails = [...new Set([...html.matchAll(EMAIL_RE)].map((m) => m[0].toLowerCase()))].slice(
    0,
    3,
  );
  // A date ("2026-12-01") also matches the phone shape, so a candidate
  // only counts when it looks dialled: a space or bracket, a leading +,
  // or at least 10 digits.
  const phones = [
    ...new Set([...html.matchAll(PHONE_RE)].map((m) => m[0].replace(/\s+/g, " ").trim())),
  ]
    .filter((p) => {
      const digits = p.replace(/\D/g, "");
      return (
        digits.length >= 7 &&
        digits.length <= 15 &&
        (/[\s(]/.test(p) || p.startsWith("+") || digits.length >= 10)
      );
    })
    .slice(0, 3);
  // Addresses live in the footer as often as the body, so they are read
  // from the whole page text, not just the main text.
  const addresses = stripTags(html)
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => STREET_RE.test(s))
    .slice(0, 2);
  const hay = `${headings.join(" ")} ${text.slice(0, 800)} ${nav.join(" ")}`;
  const hasCta =
    /book|call|contact|get a quote|order|schedule|reserve|shop now|sign up|get started|request/i.test(
      hay,
    );
  const hasReviews =
    /testimonial|review|customers say/i.test(headings.join(" ")) ||
    /testimonials|what (our|people|customers) say|rated/i.test(text) ||
    /★|★★★★★|\b\d(\.\d)?\s*stars?\b/i.test(text);
  const hasPrices = /[$£€]\s?\d/.test(text);
  const businessName = businessNameFrom(title, headings, finalUrl);
  return {
    url: finalUrl,
    businessName,
    title,
    description: description ? description.slice(0, 300) : null,
    headings,
    nav,
    text,
    textLength: text.length,
    imageCount: imgTags.length,
    imagesWithAlt,
    contact: { emails, phones, addresses },
    hasCta,
    hasReviews,
    hasPrices,
  };
}

/** Business name from the page title first (before " | " or " - "),
 *  then the first heading, then the hostname. Never invented. */
export function businessNameFrom(title: string | null, headings: string[], url: string): string {
  if (title) {
    const firstPart = title.split(/\s*[|–—\-:]\s*/)[0]!.trim();
    if (firstPart.length >= 2 && firstPart.length <= 80) return firstPart;
    if (title.length >= 2 && title.length <= 80) return title.trim();
  }
  const h1 = headings[0];
  if (h1 && h1.length >= 2 && h1.length <= 80) return h1;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Your business";
  }
}

/** Rule-based improvements — every line is grounded in what the
 *  extraction actually found (or did not find). */
export function improvementNotes(a: {
  title: string | null;
  description: string | null;
  headings: string[];
  nav: string[];
  textLength: number;
  imageCount: number;
  imagesWithAlt: number;
  contact: SiteContact;
  hasCta: boolean;
  hasReviews: boolean;
}): string[] {
  const notes: string[] = [];
  if (!a.title)
    notes.push(
      "The page has no title — the new site writes one under 60 characters so search results name the business.",
    );
  if (!a.description)
    notes.push(
      "No meta description — search results show a random snippet; the new site writes one under 155 characters.",
    );
  if (!a.hasCta)
    notes.push(
      "No clear primary action on the page — the new site leads with one button for the main goal.",
    );
  if (!a.contact.emails.length && !a.contact.phones.length) {
    notes.push(
      "No email or phone found on the page — the new site puts contact details where visitors can find them.",
    );
  }
  if (a.headings.length === 0)
    notes.push("No headings structure the page — the new site gives each section a clear title.");
  if (a.textLength < 600)
    notes.push(
      "The site says very little about the business — the new version writes fuller copy from what you tell Forge.",
    );
  if (a.imageCount > 0 && a.imagesWithAlt < a.imageCount) {
    notes.push(
      "Some photos have no alt text — the new site describes every photo for search and screen readers.",
    );
  }
  if (a.nav.length > 10)
    notes.push(
      `The menu has ${a.nav.length} items — the new site keeps navigation to the pages that matter.`,
    );
  if (a.hasReviews) {
    notes.push(
      "Your site shows customer reviews — paste 2–3 quotes into Facts and the new site will show them; Forge never copies quotes on its own.",
    );
  } else {
    notes.push(
      "No customer reviews shown — if you have quotes, add them to Facts and the new site will show them.",
    );
  }
  return notes.slice(0, 6);
}

/** Compact grounded summary for the generation brief. Bounded so the
 *  whole brief stays inside the 4,000-character generation cap. */
export function summarizeForBrief(a: {
  url: string;
  businessName: string;
  title: string | null;
  description: string | null;
  headings: string[];
  text: string;
  contact: SiteContact;
}): string {
  const lines = [
    `Source website: ${a.url}`,
    `Business: ${a.businessName}`,
    a.description ? `Says: ${a.description}` : a.text ? `Says: ${a.text.slice(0, 300)}` : null,
    a.headings.length ? `Sections: ${a.headings.slice(0, 6).join(" · ")}` : null,
    a.contact.emails.length || a.contact.phones.length
      ? `Contact: ${[...a.contact.emails, ...a.contact.phones].join(", ")}`
      : "Contact: none found on the site",
  ].filter(Boolean);
  return lines.join("\n").slice(0, 1200);
}

/** Fetch, validate and extract a public website. Throws SiteAnalyzeError
 *  with a user-facing message for anything the owner should act on. */
export async function analyzeSiteUrl(
  rawUrl: unknown,
  deps: AnalyzeDeps = {},
): Promise<SiteAnalysis> {
  const f = deps.fetch ?? globalThis.fetch;
  const resolveHost = deps.resolveHost ?? defaultResolveHost;
  const start = parseSiteUrl(rawUrl);
  if (!start) {
    throw new SiteAnalyzeError(
      "invalid_url",
      "That does not look like a website address — paste the full address, starting with https://.",
    );
  }
  let current = start;
  let html = "";
  for (let hop = 0; hop <= ANALYZE_MAX_REDIRECTS; hop++) {
    await assertPublicHost(current, resolveHost);
    try {
      html = await fetchCapped(f, current.href);
      break;
    } catch (e) {
      if (e instanceof SiteAnalyzeError) {
        if ((e as SiteAnalyzeError & { redirectTo?: string }).redirectTo) {
          if (hop >= ANALYZE_MAX_REDIRECTS) {
            throw new SiteAnalyzeError(
              "unreachable",
              "That website redirects too many times — try the address of the final page.",
            );
          }
          const next = new URL(
            (e as SiteAnalyzeError & { redirectTo: string }).redirectTo,
            current,
          );
          const parsed = parseSiteUrl(next.href);
          if (!parsed) {
            throw new SiteAnalyzeError(
              "blocked",
              "That website redirects somewhere that cannot be analyzed.",
            );
          }
          current = parsed;
          continue;
        }
        throw e;
      }
      // A fetch that throws (network down, DNS gone mid-flight, timeout)
      // is an unreachable site, not a crash.
      throw new SiteAnalyzeError(
        "unreachable",
        "That website could not be reached — check the address and try again.",
      );
    }
  }
  const extracted = extractSite(html, current.href);
  if (extracted.textLength < ANALYZE_THIN_TEXT_MIN) {
    throw new SiteAnalyzeError(
      "thin",
      "That page could be read, but it has almost no text to work from — it may load its content with JavaScript. Describe the business instead and Forge will write from that.",
    );
  }
  const improvements = improvementNotes(extracted);
  const facts = summarizeForBrief(extracted);
  return { ...extracted, improvements, facts };
}

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

/** POST { url } → { ok, analysis } or { ok: false, error, code }.
 *  Signed-in only (the same Bearer check as generation) — the fetch
 *  itself costs nothing, so no usage claim is taken. */
export async function handleAnalyzeSite(
  request: Request,
  deps: AnalyzeDeps & {
    authenticate?: (token: string) => Promise<string | null>;
  } = {},
): Promise<Response> {
  if (request.method !== "POST")
    return json(405, { ok: false, error: "Use POST.", code: "invalid_url" });
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token)
    return json(401, {
      ok: false,
      error: "Please sign in to analyze a website.",
      code: "invalid_url",
    });
  if (deps.authenticate) {
    let userId: string | null = null;
    try {
      userId = await deps.authenticate(token);
    } catch {
      return json(503, {
        ok: false,
        error: "Sign-in could not be checked right now. Try again shortly.",
        code: "unreachable",
      });
    }
    if (!userId)
      return json(401, {
        ok: false,
        error: "Please sign in to analyze a website.",
        code: "invalid_url",
      });
  }
  let input: { url?: unknown };
  try {
    input = await request.json();
  } catch {
    return json(400, { ok: false, error: "That request could not be read.", code: "invalid_url" });
  }
  try {
    const analysis = await analyzeSiteUrl(input.url, deps);
    return json(200, { ok: true, analysis });
  } catch (e) {
    if (e instanceof SiteAnalyzeError) {
      const status =
        e.code === "invalid_url" || e.code === "blocked" ? 400 : e.code === "thin" ? 422 : 502;
      return json(status, { ok: false, error: e.message, code: e.code });
    }
    console.error("[ForgeAI] Site analysis failed:", e);
    return json(502, {
      ok: false,
      error: "That website could not be reached — check the address and try again.",
      code: "unreachable",
    });
  }
}

export async function respond(request: Request): Promise<Response> {
  const { serverBackend } = await import("./backend.server");
  return handleAnalyzeSite(request, {
    authenticate: async (token) => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500)
          throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
  });
}
