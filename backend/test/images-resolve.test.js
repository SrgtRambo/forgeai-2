import { test } from "node:test";
import assert from "node:assert/strict";
import { createImageResolver } from "../src/images/resolve.js";

const provider = (photos) => ({
  search: async () => photos,
});

test("resolver prefers a photo at or above the minimum width", async () => {
  const small = { width: 1200 };
  const big = { width: 2400 };
  const { resolveImage } = createImageResolver({ unsplash: provider([small, big]), pexels: null });
  const out = await resolveImage({ id: "hero", query: "cafe", aspect: "landscape" });
  assert.equal(out.photo, big);
});

test("resolver falls back to the widest photo when none reach the minimum", async () => {
  const a = { width: 900 };
  const b = { width: 1600 };
  const c = { width: 1100 };
  const { resolveImage } = createImageResolver({ unsplash: provider([a]), pexels: provider([b, c]) });
  const out = await resolveImage({ id: "hero", query: "cafe", aspect: "landscape" });
  assert.equal(out.photo, b);
});

test("resolver returns no photo when providers return nothing", async () => {
  const { resolveImage } = createImageResolver({ unsplash: provider([]), pexels: provider([]) });
  const out = await resolveImage({ id: "hero", query: "cafe", aspect: "landscape" });
  assert.equal(out.photo, null);
});
