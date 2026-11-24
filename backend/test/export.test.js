import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { buildSite } from "../src/site/build.js";
import { collectBriefImages } from "../src/site/brief-images.js";
import { buildZip } from "../src/packager.js";

function baseSpec() {
  return buildSpecFromAnalysis({
    businessType: "restaurant",
    businessName: "Testaurant",
    businessSummary: "A neighborhood restaurant.",
  });
}

test("collectBriefImages passes uploads through and skips unresolvable stock", async () => {
  const spec = baseSpec();
  spec.images.push({ id: "hero-1", slot: "hero", query: "cafe interior", aspect: "landscape", alt: "Cafe interior" });
  const slotId = "hero-1";
  const fakeDb = {
    query: async () => [
      { slot_id: slotId, source: "upload", storage_key: "k1", credit: { provider: "customer" } },
      { slot_id: "other-slot", source: "stock", storage_key: null, credit: {} },
    ],
  };
  const images = await collectBriefImages({
    db: fakeDb,
    briefId: "b1",
    spec,
    unsplash: null,
    pexels: null,
    storageGet: async () => ({ buffer: Buffer.from("jpeg-bytes") }),
  });
  assert.equal(images.length, 1);
  assert.equal(images[0].source, "upload");
  assert.equal(images[0].filePath, `assets/images/${slotId}.jpg`);
});

test("built site zips into a transferable archive", async () => {
  const spec = baseSpec();
  const { files } = await buildSite(spec, [], {});
  const zip = await buildZip("Testaurant", files);
  assert.equal(zip.subarray(0, 2).toString(), "PK");
  const unzipped = await JSZip.loadAsync(zip);
  const names = Object.keys(unzipped.files);
  assert.ok(names.some((n) => n.endsWith("index.html")), names.join(","));
});

test("global CSS gives buttons a hover state and a branded selection", async () => {
  const { files } = await buildSite(baseSpec(), [], {});
  const css = files["css/site.css"];
  assert.match(css, /\.btn:hover \{ filter: brightness\(1\.08\)/);
  assert.match(css, /::selection \{ background: var\(--brand\)/);
});
