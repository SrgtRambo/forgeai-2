// Final integrity check of a built site's file map (HTML/CSS/assets), run by
// buildSiteFilesForPlan — the one pipeline the ZIP download and the deploy
// share — so a broken export is repaired or refused, never just reported.
// Pure and in-memory: it never fetches anything. External links, mailto/tel,
// data: URIs and the site's own /api/ runtime endpoints are left alone.
export type SiteFiles = Record<string, string | Uint8Array | Buffer>;
export interface IntegrityIssue { file: string; kind: "broken-link" | "missing-asset" | "missing-fragment" | "placeholder" | "unsafe-path"; detail: string }
export interface IntegrityResult { files: SiteFiles; repaired: IntegrityIssue[]; issues: IntegrityIssue[] }

const isText = (p: string) => /\.(html?|css)$/i.test(p);
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** Normalise a site-relative path; null when it escapes the root or is malformed. */
export function resolveLocal(fromFile: string, ref: string): string | null {
  let path = ref.split("#")[0]!.split("?")[0]!;
  try { path = decodeURIComponent(path); } catch { return null; }
  if (/[\\\0]/.test(path)) return null;
  const base = path.startsWith("/") ? [] : fromFile.split("/").slice(0, -1);
  const out = [...base];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") { if (!out.length) return null; out.pop(); continue; }
    out.push(seg);
  }
  let resolved = out.join("/");
  if (path === "" ) return fromFile;
  if (path.endsWith("/") || resolved === "") resolved = resolved ? `${resolved}/index.html` : "index.html";
  return resolved;
}

/** Script bodies are inert source, never visible text: blank each body but keep the real opening
 *  tag (so `<script src>` is still checked), and drop comments. */
const stripInert = (html: string) =>
  html.replace(/<!--[\s\S]*?-->/g, "").replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, "$1</script>");

/** Apply `fn` to everything except script bodies (which stay byte-for-byte). */
const outsideScripts = (html: string, fn: (part: string) => string) =>
  html.split(/(<script\b[^>]*>[\s\S]*?<\/script>)/gi).map((part, i) => (i % 2 ? part : fn(part))).join("");

type Attrs = Record<string, string>;
/** Every tag with its attributes: double-quoted, single-quoted AND unquoted values are parsed, so
 *  markup written without quotes is never silently skipped. */
function tagsOf(html: string): Array<{ name: string; attrs: Attrs }> {
  const out: Array<{ name: string; attrs: Attrs }> = [];
  for (const m of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'=<>`/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g)) {
    const attrs: Attrs = {};
    for (const a of m[2]!.matchAll(/([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      attrs[a[1]!.toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
    }
    out.push({ name: m[1]!.toLowerCase(), attrs });
  }
  return out;
}

const PLACEHOLDERS: Array<[RegExp, string]> = [
  [/lorem ipsum|dolor sit amet/gi, "lorem ipsum text"],
  [/\{\{[^}]*\}\}|\{%[^%]*%\}/g, "unfilled template field"],
  [/\[(?:your|insert|add|business|company)[^\]]{0,40}\]/gi, "bracketed placeholder"],
  [/(?:insert|your) (?:text|content|description) here/gi, "placeholder instruction"],
  [/dummyimage\.com|placehold\.co|via\.placeholder\.com|placeimg\.com/gi, "placeholder image host"],
];

function visibleText(html: string): string {
  const body = stripInert(html).replace(/<style\b[\s\S]*?<\/style>/gi, "");
  const attrs = tagsOf(body).flatMap((t) => ["alt", "title", "aria-label", "placeholder", "content", "value"].map((k) => t.attrs[k]).filter((v): v is string => !!v));
  const text = body.replace(/<[^>]+>/g, " ");
  return [text, ...attrs].join("\n");
}

const idsOf = (html: string) => new Set([...stripInert(html).matchAll(/\b(?:id|name)="([^"]+)"/g)].map((m) => m[1]!));

/**
 * `author` is text the owner supplied (brief, business name, copy): a
 * placeholder-looking string that the author wrote is theirs, not a leftover.
 */
export function checkSiteIntegrity(input: SiteFiles, options: { author?: string[] } = {}): IntegrityResult {
  const files: SiteFiles = { ...input };
  const repaired: IntegrityIssue[] = [];
  const issues: IntegrityIssue[] = [];
  const has = (p: string) => Object.prototype.hasOwnProperty.call(files, p);
  const author = (options.author ?? []).join("\n").replace(/\s+/g, " ").toLowerCase();

  const classify = (file: string, ref: string, tagIsAsset: boolean): "ok" | "skip" | { missing: string } | { unsafe: true } => {
    const r = ref.trim();
    if (!r || EXTERNAL.test(r) || r.startsWith("#")) return "skip";
    if (r.startsWith("/api/")) return "skip"; // the site's runtime endpoints
    const target = resolveLocal(file, r);
    if (target === null) return { unsafe: true };
    return has(target) ? "ok" : { missing: target };
    void tagIsAsset;
  };

  for (const path of Object.keys(files)) {
    const raw = files[path];
    if (typeof raw !== "string" || !isText(path)) continue;
    let content = raw;

    if (/\.html?$/i.test(path)) {
      // Images: a missing local image is a known safe fallback — drop that
      // one <img> (text-first), never leave a broken picture. Script bodies are untouched.
      content = outsideScripts(content, (part) => part.replace(/<img\b[^>]*>/gi, (tag) => {
        const attrs = tagsOf(tag)[0]?.attrs ?? {};
        const refs = [attrs.src ?? "", ...(attrs.srcset ?? "").split(",").map((x) => x.trim().split(/\s+/)[0] ?? "")].filter(Boolean);
        for (const ref of refs) {
          const c = classify(path, ref, true);
          if (typeof c === "object" && "missing" in c) {
            repaired.push({ file: path, kind: "missing-asset", detail: `removed <img> whose file ${c.missing} was not built` });
            return "";
          }
          if (typeof c === "object" && "unsafe" in c) issues.push({ file: path, kind: "unsafe-path", detail: `image path ${ref}` });
        }
        return tag;
      }));
      const after = stripInert(content);
      const tags = tagsOf(after);
      for (const t of tags) {
        for (const attr of ["href", "src", "poster", "action", "srcset", "data"] as const) {
          const value = t.attrs[attr];
          if (value === undefined) continue;
          if (attr === "data" && t.name !== "object") continue;
          const values = attr === "srcset" ? value.split(",").map((x) => x.trim().split(/\s+/)[0] ?? "") : [value];
          for (const v of values) {
            const c = classify(path, v, attr !== "href");
            if (typeof c === "object" && "unsafe" in c) issues.push({ file: path, kind: "unsafe-path", detail: `${t.name} ${attr}="${v}" leaves the site` });
            else if (typeof c === "object") issues.push({ file: path, kind: attr === "href" && t.name === "a" ? "broken-link" : "missing-asset", detail: `${t.name} ${attr}="${v}" → ${c.missing} is not in the export` });
          }
        }
        // Fragment targets that point at a page of this export.
        const href = t.attrs.href;
        if (t.name === "a" && href && href.includes("#")) {
          const [pagePart, frag] = [href.slice(0, href.indexOf("#")), href.slice(href.indexOf("#") + 1)];
          if (!frag || EXTERNAL.test(pagePart) || pagePart.startsWith("/api/") || pagePart.split("?")[0] === "" && pagePart !== "") continue;
          const target = pagePart ? resolveLocal(path, pagePart) : path;
          if (!target) continue;
          const doc = target === path ? content : files[target];
          if (typeof doc !== "string" || !/\.html?$/i.test(target)) continue;
          let f = frag; try { f = decodeURIComponent(frag); } catch { /* keep */ }
          if (f === "top" || idsOf(doc).has(f)) continue;
          issues.push({ file: path, kind: "missing-fragment", detail: `#${frag} does not exist on ${target}` });
        }
      }
      // Placeholder leftovers: EVERY occurrence in what visitors read and in attribute values /
      // URLs. Only an occurrence that sits inside text the owner wrote is theirs; scripts never count.
      const urlValues = tags.flatMap((t) => Object.values(t.attrs));
      const surfaces = [visibleText(content), ...urlValues];
      const seen = new Set<string>();
      for (const surface of surfaces) {
        for (const [re, label] of PLACEHOLDERS) {
          for (const hit of surface.matchAll(re)) {
            const at = hit.index ?? 0;
            const norm = (v: string) => v.replace(/\s+/g, " ").toLowerCase();
            const around = norm(surface.slice(Math.max(0, at - 12), at + hit[0].length + 12)).trim();
            const authorOwned = author.includes(around) || (at < 12 && author.includes(norm(surface.slice(0, at + hit[0].length + 12)).trim()));
            const key = `${label}|${hit[0]}|${at}`;
            if (authorOwned || seen.has(key)) continue;
            seen.add(key);
            issues.push({ file: path, kind: "placeholder", detail: `${label}: "${hit[0].slice(0, 40)}"` });
          }
        }
      }
      for (const m of visibleText(content).matchAll(/(?:^|\s)(undefined|NaN|null|\[object Object\])(?=\s|$)/g)) {
        if (!author.includes(m[1]!.toLowerCase())) issues.push({ file: path, kind: "placeholder", detail: `stray "${m[1]}" in visible text` });
      }
    } else {
      // CSS: url() references to local files.
      content = content.replace(/(background(?:-image)?\s*:[^;{}]*?)url\(\s*(["']?)([^)"']+)\2\s*\)/gi, (whole, pre: string, _q: string, ref: string) => {
        const c = classify(path, ref, true);
        if (typeof c === "object" && "missing" in c) {
          repaired.push({ file: path, kind: "missing-asset", detail: `background ${ref} → ${c.missing} not built; dropped that image` });
          return `${pre}none`;
        }
        return whole;
      });
      for (const m of content.matchAll(/url\(\s*(["']?)([^)"']+)\1\s*\)/gi)) {
        const c = classify(path, m[2]!, true);
        if (typeof c === "object") issues.push({ file: path, kind: "missing-asset", detail: `css url(${m[2]}) cannot be resolved` });
      }
    }
    files[path] = content;
  }
  return { files, repaired, issues };
}

export class SiteIntegrityError extends Error {
  constructor(public issues: IntegrityIssue[]) {
    super(`The export has ${issues.length} problem(s) that could not be repaired safely: ${issues.slice(0, 5).map((i) => `${i.file}: ${i.detail}`).join("; ")}`);
    this.name = "SiteIntegrityError";
  }
}
