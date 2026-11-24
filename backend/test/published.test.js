import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDomain,
  isValidDomain,
  siteFileKey,
  contentTypeFor,
  publishedPathCandidates,
  pickPublishedFile,
  persistBuiltFiles,
} from "../src/site/published.js";

test("path candidates: root, page, asset, traversal", () => {
  assert.deepEqual(publishedPathCandidates(""), ["index.html"]);
  assert.deepEqual(publishedPathCandidates("about"), ["about", "about.html"]);
  assert.deepEqual(publishedPathCandidates("css/site.css"), ["css/site.css"]);
  assert.deepEqual(publishedPathCandidates("../secret"), []);
  assert.deepEqual(publishedPathCandidates("/about"), ["about", "about.html"]);
});

test("pickPublishedFile resolves pages and misses cleanly", () => {
  const files = { "index.html": "<h1>Home</h1>", "about.html": "<h1>About</h1>" };
  assert.equal(pickPublishedFile("", files).path, "index.html");
  assert.equal(pickPublishedFile("about", files).path, "about.html");
  assert.equal(pickPublishedFile("nope", files), null);
});

test("persistBuiltFiles stores every file under the brief's site prefix", async () => {
  const stored = [];
  const count = await persistBuiltFiles({
    storagePut: async (key, buffer, type) => stored.push({ key, body: buffer.toString(), type }),
    briefId: "b1",
    files: { "index.html": "<h1>x</h1>", "css/site.css": "a{}", "assets/images/hero.jpg": Buffer.from("jpg") },
  });
  assert.equal(count, 3);
  assert.equal(stored[0].key, "briefs/b1/site/index.html");
  assert.equal(stored[0].type, "text/html; charset=utf-8");
  assert.equal(stored[2].key, siteFileKey("b1", "assets/images/hero.jpg"));
  assert.equal(stored[2].type, "image/jpeg");
});

test("contentTypeFor covers the built file set", () => {
  assert.equal(contentTypeFor("index.html"), "text/html; charset=utf-8");
  assert.equal(contentTypeFor("js/app.js"), "text/javascript; charset=utf-8");
  assert.equal(contentTypeFor("photo.webp"), "image/webp");
  assert.equal(contentTypeFor("mystery.bin"), "application/octet-stream");
});

test("normalizeDomain strips scheme, path, port, trailing dot", () => {
  assert.equal(normalizeDomain("https://www.Example.com/"), "www.example.com");
  assert.equal(normalizeDomain("example.com:8080"), "example.com");
  assert.equal(normalizeDomain("SHOP.example.com."), "shop.example.com");
  assert.equal(normalizeDomain(""), "");
});

test("isValidDomain accepts real domains and rejects junk", () => {
  assert.equal(isValidDomain("www.example.com"), true);
  assert.equal(isValidDomain("shop.my-bakery.co"), true);
  assert.equal(isValidDomain("localhost"), false);
  assert.equal(isValidDomain("192.168.0.1"), false);
  assert.equal(isValidDomain("-bad.com"), false);
  assert.equal(isValidDomain("bad_domain.com"), false);
  assert.equal(isValidDomain("example.c"), false);
});
