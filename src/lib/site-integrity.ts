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

const stripInert = (html: string) =>
  html.replace(/<!--[\s\S]*?-->/g, "").replace(/<script\b[\s\S]*?<\/script>/gi, "<script></script>");

const PLACEHOLDERS: Array<[RegExp, string]> = [
  [/lorem ipsum|dolor sit amet/i, "lorem ipsum text"],
  [/\{\{[^}]*\}\}|\{%[^%]*%\}/, "unfilled template field"],
  [/\[(?:your|insert|add|business|company)[^\]]{0,40}\]/i, "bracketed placeholder"],
  [/(?:insert|your) (?:text|content|description) here/i, "placeholder instruction"],
  [/dummyimage\.com|placehold\.co|via\.placeholder\.com|placeimg\.com/i, "placeholder image host"],
];

function visibleText(html: string): string {
  const body = stripInert(html).replace(/<style\b[\s\S]*?<\/style>/gi, "");
  const attrs = [...body.matchAll(/\b(?:alt|title|aria-label|placeholder|content)="([^"]*)"/gi)].map((m) => m[1]!);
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
  const author = (options.author ?? []).join("\n").toLowerCase();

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
      const scan = stripInert(content);
      // Images: a missing local image is a known safe fallback — drop that
      // one <img> (text-first), never leave a broken picture.
      content = content.replace(/<img\b[^>]*>/gi, (tag) => {
        if (!scan.includes(tag)) return tag;
        const src = /\bsrc="([^"]*)"/i.exec(tag)?.[1] ?? "";
        const srcset = /\bsrcset="([^"]*)"/i.exec(tag)?.[1] ?? "";
        const refs = [src, ...srcset.split(",").map((s) => s.trim().split(/\s+/)[0] ?? "")].filter(Boolean);
        for (const ref of refs) {
          const c = classify(path, ref, true);
          if (typeof c === "object" && "missing" in c) {
            repaired.push({ file: path, kind: "missing-asset", detail: `removed <img> whose file ${c.missing} was not built` });
            return "";
          }
          if (typeof c === "object" && "unsafe" in c) { issues.push({ file: path, kind: "unsafe-path", detail: `image path ${ref}` }); }
        }
        return tag;
      });
      const after = stripInert(content);
      const attrRe = /<(a|link|script|source|video|audio|iframe|form|area)\b[^>]*?\s(href|src|poster|action|srcset)="([^"]*)"/gi;
      for (const m of after.matchAll(attrRe)) {
        const [, tagName, attr, value] = m as unknown as [string, string, string, string];
        const values = attr.toLowerCase() === "srcset" ? value.split(",").map((s) => s.trim().split(/\s+/)[0] ?? "") : [value];
        for (const v of values) {
          const c = classify(path, v, attr !== "href");
          if (typeof c === "object" && "unsafe" in c) issues.push({ file: path, kind: "unsafe-path", detail: `${tagName} ${attr}="${v}" leaves the site` });
          else if (typeof c === "object") issues.push({ file: path, kind: attr === "href" && tagName.toLowerCase() === "a" ? "broken-link" : "missing-asset", detail: `${tagName} ${attr}="${v}" → ${c.missing} is not in the export` });
        }
      }
      // Fragment targets that point at a page of this export.
      for (const m of after.matchAll(/<a\b[^>]*?\shref="([^"#]*)#([^"]+)"/gi)) {
        const [, pagePart, frag] = m as unknown as [string, string, string];
        if (EXTERNAL.test(pagePart) || pagePart.startsWith("/api/")) continue;
        const target = pagePart ? resolveLocal(path, pagePart) : path;
        if (!target) continue;
        const t = target === path ? content : files[target];
        if (typeof t !== "string" || !/\.html?$/i.test(target)) continue;
        let f = frag; try { f = decodeURIComponent(frag); } catch { /* keep */ }
        if (f === "top" || idsOf(t).has(f)) continue;
        issues.push({ file: path, kind: "missing-fragment", detail: `#${frag} does not exist on ${target}` });
      }
      // Placeholder leftovers in what visitors read — never in scripts.
      const text = visibleText(content);
      const rawAfter = after;
      for (const [re, label] of PLACEHOLDERS) {
        const hit = re.exec(text) ?? re.exec(rawAfter);
        if (hit && !author.includes(hit[0].toLowerCase())) issues.push({ file: path, kind: "placeholder", detail: `${label}: "${hit[0].slice(0, 40)}"` });
      }
      for (const m of text.matchAll(/(?:^|\s)(undefined|NaN|null|\[object Object\])(?=\s|$)/g)) {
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
