// Openverse provider tests: search mapping, error handling, resolver
// ordering (Unsplash → Pexels → Openverse → Commons) and the credit line
// that lands in assets/CREDITS.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createOpenverseProvider } from "../src/images/openverse.js";
import { createImageResolver, resolveAndDownload } from "../src/images/resolve.js";

// Minimal 1x1 red JPEG, generated once per run by sharp (a repo dep).
import sharp from "sharp";

const openversePayload = {
  results: [
    {
      title: "Bike shop front",
      thumbnail: "https://live.staticflickr.com/1/2_abc_q.jpg",
      url: "https://live.staticflickr.com/1/2_abc_b.jpg",
      foreign_landing_url: "https://www.flickr.com/photos/example/2",
      license: "by",
      creator: "Jane Photographer",
      width: 2400,
      height: 1600,
    },
    {
      title: "Second photo",
      thumbnail: "https://live.staticflickr.com/1/3_def_q.jpg",
      url: "https://live.staticflickr.com/1/3_def_b.jpg",
      foreign_landing_url: "https://www.flickr.com/photos/example/3",
      license: "by-sa",
      creator: "John Shooter",
      width: 1200,
      height: 800,
    },
  ],
};

function mockFetch(body, { ok = true, status = 200 } = {}) {
  return async () => ({
    ok,
    status,
    json: async () => body,
  });
}

test("openverse: search maps the API shape to the provider photo shape", async () => {
  const provider = createOpenverseProvider({ fetchImpl: mockFetch(openversePayload) });
  const photos = await provider.search({ query: "bike shop", perPage: 5 });
  assert.equal(photos.length, 2);
  const [first] = photos;
  assert.equal(first.width, 2400);
  assert.equal(first.height, 1600);
  // Thumbnail first: the direct source URL 429s from some networks.
  assert.equal(first.src.large, "https://live.staticflickr.com/1/2_abc_q.jpg");
  assert.equal(first.src.original, "https://live.staticflickr.com/1/2_abc_b.jpg");
  assert.equal(first.url, "https://www.flickr.com/photos/example/2");
  assert.equal(first.photographer, "Jane Photographer");
  assert.equal(first.license, "by");
});

test("openverse: search asks for commercial-use photos and filters dead links", async () => {
  let seenUrl = "";
  const provider = createOpenverseProvider({
    fetchImpl: async (url) => {
      seenUrl = url;
      return { ok: true, status: 200, json: async () => ({ results: [] }) };
    },
  });
  await provider.search({ query: "bike shop" });
  assert.ok(seenUrl.startsWith("https://api.openverse.org/v1/images/"));
  assert.ok(seenUrl.includes("license_type=commercial"));
  assert.ok(seenUrl.includes("filter_dead=true"));
  assert.ok(seenUrl.includes("q=bike+shop") || seenUrl.includes("q=bike%20shop"));
});

test("openverse: empty query and failed responses return no photos", async () => {
  const provider = createOpenverseProvider({ fetchImpl: mockFetch(openversePayload) });
  assert.deepEqual(await provider.search({ query: "" }), []);
  assert.deepEqual(await provider.search({ query: "   " }), []);

  const failing = createOpenverseProvider({ fetchImpl: mockFetch({}, { ok: false, status: 500 }) });
  await assert.rejects(failing.search({ query: "bike" }), /Openverse 500/);

  const notFound = createOpenverseProvider({ fetchImpl: mockFetch({}, { ok: false, status: 404 }) });
  assert.deepEqual(await notFound.search({ query: "bike" }), []);

  const throwing = createOpenverseProvider({
    fetchImpl: async () => { throw new Error("network down"); },
  });
  await assert.rejects(throwing.search({ query: "bike" }), /network down/);
});

test("resolver: openverse is tried after pexels and before commons", async () => {
  const empty = { search: async () => [] };
  const openversePhoto = { width: 2400, height: 1600 };
  const openverse = { search: async () => [openversePhoto] };
  const order = [];
  const tracked = (name, photos) => ({
    search: async () => { order.push(name); return photos; },
  });

  // Unsplash and Pexels empty → Openverse wins over Commons.
  const { resolveImage } = createImageResolver({
    unsplash: tracked("unsplash", []),
    pexels: tracked("pexels", []),
    openverse: tracked("openverse", [openversePhoto]),
    commons: tracked("commons", [{ width: 3000 }]),
  });
  const out = await resolveImage({ id: "hero", query: "bike shop", aspect: "landscape" });
  assert.equal(out.photo, openversePhoto);
  assert.deepEqual(order, ["unsplash", "pexels", "openverse"]);

  // Unsplash hit → Openverse never consulted.
  const out2 = await createImageResolver({
    unsplash: tracked("unsplash", [{ width: 2400 }]),
    pexels: tracked("pexels", []),
    openverse: tracked("openverse", [openversePhoto]),
    commons: tracked("commons", []),
  }).resolveImage({ id: "hero", query: "bike shop", aspect: "landscape" });
  assert.equal(out2.photo.width, 2400);

  // Openverse empty → Commons is the floor.
  const out3 = await createImageResolver({
    unsplash: empty,
    pexels: empty,
    openverse: empty,
    commons: { search: async () => [{ width: 3000 }] },
  }).resolveImage({ id: "hero", query: "bike shop", aspect: "landscape" });
  assert.equal(out3.photo.width, 3000);
});

test("resolveAndDownload: openverse photo downloads and credits Openverse", async () => {
  const jpeg = await sharp({
    create: { width: 100, height: 100, channels: 3, background: { r: 255, g: 0, b: 0 } },
  }).jpeg().toBuffer();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: (k) => (k.toLowerCase() === "content-type" ? "image/jpeg" : null) },
    arrayBuffer: async () => jpeg.buffer.slice(jpeg.byteOffset, jpeg.byteOffset + jpeg.byteLength),
  });
  try {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "forge-openverse-"));
    const destPath = path.join(dir, "hero.jpg");
    try {
      const openverse = createOpenverseProvider({ fetchImpl: mockFetch(openversePayload) });
      const result = await resolveAndDownload({
        slot: { id: "hero", query: "bike shop", aspect: "landscape" },
        destPath,
        unsplash: { search: async () => [] },
        pexels: { search: async () => [] },
        openverse,
        commons: { search: async () => [] },
      });
      assert.equal(result.source, "stock");
      assert.equal(result.filePath, destPath);
      assert.equal(result.placeholder, false);
      assert.equal(result.credit.provider, "Openverse");
      assert.equal(result.credit.photographer, "Jane Photographer");
      assert.equal(result.credit.license, "by");
      assert.equal(result.credit.sourceUrl, "https://www.flickr.com/photos/example/2");
      const stat = await fs.stat(destPath);
      assert.ok(stat.size > 0);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolveAndDownload: no provider hit still returns the designed placeholder", async () => {
  const empty = { search: async () => [] };
  const result = await resolveAndDownload({
    slot: { id: "hero", query: "bike shop", aspect: "landscape" },
    destPath: path.join(os.tmpdir(), "forge-openverse-none.jpg"),
    unsplash: empty,
    pexels: empty,
    openverse: empty,
    commons: empty,
  });
  assert.equal(result.placeholder, true);
  assert.equal(result.filePath, null);
  assert.equal(result.credit.license, "designed placeholder");
});
