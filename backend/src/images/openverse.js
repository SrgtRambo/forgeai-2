// Openverse stock image provider — no API key, no signup.
// https://api.openverse.org/v1/images/
//
// Openverse sits between Pexels and Commons in the resolver order: real
// CC-licensed photography (commercial use) with reliable thumbnails, so
// generated sites get photos even when no Unsplash/Pexels key is set.
// Every result carries creator + license, so the credit line in
// assets/CREDITS.md is honest, not invented.
//
// Shape matches commons.js: createOpenverseProvider() returns
// { search({ query, perPage }) } and each photo carries
// { width, height, src: { large, original }, url, photographer,
//   photographerUrl, license }.

const ENDPOINT = "https://api.openverse.org/v1/images/";
const USER_AGENT = "ForgeAI/1.0 (https://forgeai.foundable.app)";

export function createOpenverseProvider({ timeoutMs = 10_000, fetchImpl } = {}) {
  const doFetch = fetchImpl || fetch;

  async function search({ query, perPage = 10 }) {
    if (!query || typeof query !== "string" || !query.trim()) return [];
    const url = new URL(ENDPOINT);
    url.searchParams.set("q", query.trim());
    url.searchParams.set("page_size", String(Math.max(1, Math.min(perPage, 50))));
    url.searchParams.set("license_type", "commercial");
    url.searchParams.set("filter_dead", "true");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await doFetch(url.toString(), {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 429 || response.status >= 500)
          throw new Error(`Openverse ${response.status}`);
        return [];
      }
      const data = await response.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      return results
        .filter((r) => r.thumbnail || r.url)
        .map((r) => ({
          width: typeof r.width === "number" ? r.width : 0,
          height: typeof r.height === "number" ? r.height : 0,
          // Prefer the thumbnail (served through Openverse's host) over
          // the direct source URL, which 429s from some networks.
          src: {
            large: r.thumbnail || r.url,
            original: r.url || r.thumbnail,
          },
          url: r.foreign_landing_url || r.url || "",
          photographer: r.creator || "Openverse contributor",
          photographerUrl: "",
          license: r.license || "CC",
        }));
    } finally {
      clearTimeout(timer);
    }
  }

  return { search };
}
