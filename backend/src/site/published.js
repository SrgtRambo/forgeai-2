// Persisting and resolving built site files for published URLs.
// Every non-failed rebuild stores its built files under
// briefs/<briefId>/site/<path>; the public /sites/<slug> route serves
// them as real HTML/CSS/JS. Path resolution stays conservative: no
// traversal, exact file or "<page>.html" only.

export function siteFileKey(briefId, path) {
  return `briefs/${briefId}/site/${path}`;
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
};

export function contentTypeFor(path) {
  const dot = String(path).lastIndexOf(".");
  const ext = dot >= 0 ? String(path).slice(dot).toLowerCase() : "";
  return CONTENT_TYPES[ext] || "application/octet-stream";
}

export function publishedPathCandidates(requestPath) {
  const clean = String(requestPath || "").replace(/^\/+/, "");
  if (clean.includes("..")) return [];
  if (clean === "") return ["index.html"];
  if (clean.includes(".")) return [clean];
  return [clean, `${clean}.html`];
}

export function pickPublishedFile(requestPath, files) {
  for (const candidate of publishedPathCandidates(requestPath)) {
    if (files && Object.prototype.hasOwnProperty.call(files, candidate)) {
      return { path: candidate, content: files[candidate] };
    }
  }
  return null;
}

export async function persistBuiltFiles({ storagePut, briefId, files }) {
  const entries = Object.entries(files || {});
  for (const [path, content] of entries) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
    await storagePut(siteFileKey(briefId, path), buffer, contentTypeFor(path));
  }
  return entries.length;
}

// --- Custom domains -------------------------------------------------

export function normalizeDomain(input) {
  let d = String(input || "").trim().toLowerCase();
  d = d.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  return d;
}

export function isValidDomain(domain) {
  if (!domain || domain.length > 253) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(domain)) return false;
  const labels = String(domain).split(".");
  if (labels.length < 2) return false;
  const labelOk = (l) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l) && l.length <= 63;
  return labels.every(labelOk) && /^[a-z]{2,}$/.test(labels[labels.length - 1]);
}
