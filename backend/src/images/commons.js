// Wikimedia Commons stock image provider — no API key required.
// https://commons.wikimedia.org/w/api.php
//
// Commons is the always-available floor of the image pipeline: when no
// Unsplash/Pexels key is configured, generated sites still get real
// photography instead of designed placeholders. Every Commons file is
// freely licensed; credit metadata (artist + license) is returned with
// each photo and lands in assets/CREDITS.md like the other providers.

const ENDPOINT = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT = "ForgeAI/1.0 (website generator; commons image search)";

function stripHtml(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function createCommonsProvider({ timeoutMs = 10_000, fetchImpl } = {}) {
  const doFetch = fetchImpl || fetch;

  async function search({ query, perPage = 10 }) {
    const url = new URL(ENDPOINT);
    url.searchParams.set("action", "query");
    url.searchParams.set("generator", "search");
    url.searchParams.set("gsrsearch", `${query} filetype:bitmap`);
    url.searchParams.set("gsrnamespace", "6"); // File:
    url.searchParams.set("gsrlimit", String(perPage));
    url.searchParams.set("prop", "imageinfo");
    url.searchParams.set("iiprop", "url|size|mime|extmetadata");
    url.searchParams.set("iiurlwidth", "1600");
    url.searchParams.set("format", "json");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await doFetch(url.toString(), {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 429 || response.status >= 500)
          throw new Error(`Commons ${response.status}`);
        return [];
      }
      const data = await response.json();
      const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
      pages.sort((a, b) => (a.index || 0) - (b.index || 0));
      const photos = [];
      for (const page of pages) {
        const info = page.imageinfo?.[0];
        if (!info) continue;
        if (!/image\/(jpeg|png)/.test(info.mime || "")) continue;
        const meta = info.extmetadata || {};
        photos.push({
          width: info.width || 0,
          height: info.height || 0,
          src: {
            large: info.thumburl || info.url,
            original: info.url,
          },
          url: info.descriptionurl || info.url,
          photographer: stripHtml(meta.Artist?.value) || "Wikimedia Commons contributor",
          photographerUrl: "",
          license: stripHtml(meta.LicenseShortName?.value) || "CC",
        });
      }
      return photos;
    } finally {
      clearTimeout(timer);
    }
  }

  return { search };
}
