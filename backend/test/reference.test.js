import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseReferenceUrl,
  extractDesignEvidence,
  paletteFromEvidence,
  fontsFromEvidence,
  fetchReferenceDesign,
  applyReferenceDesign,
} from "../src/site/reference.js";
import { alternateDesigns, enforcePresetDesign } from "../src/site/design/presets.js";
import { validatePalette } from "../src/site/design/palette.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";

const HTML = `<!doctype html><html><head>
<meta name="theme-color" content="#fdf8f0">
<link rel="stylesheet" href="/style.css">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@700&family=Inter:wght@400&display=swap" rel="stylesheet">
<style>body { background:#fdf8f0; color:#20242a; } a { color:#b3541e; } .btn { background:#b3541e; border-color:#2f5d3a; }</style>
</head><body><h1 style="color:#b3541e">Hi</h1></body></html>`;
const CSS = `.hero { background: #fdf8f0; } .x { color: rgb(179, 84, 30); font-family: 'Fraunces', serif; }`;

test("parseReferenceUrl accepts public http(s), rejects private and junk", () => {
  assert.ok(parseReferenceUrl("https://example.com/page"));
  assert.equal(parseReferenceUrl("http://localhost:3000/x"), null);
  assert.equal(parseReferenceUrl("http://192.168.1.5/x"), null);
  assert.equal(parseReferenceUrl("ftp://example.com"), null);
  assert.equal(parseReferenceUrl("not a url"), null);
  assert.equal(parseReferenceUrl(""), null);
});

test("evidence extraction finds colors, theme color, and fonts", () => {
  const ev = extractDesignEvidence(HTML, [CSS]);
  assert.equal(ev.themeColor, "#fdf8f0");
  assert.ok(ev.colors.some((c) => c.hex === "#b3541e"));
  assert.ok(ev.fonts.includes("Fraunces"));
  assert.ok(ev.fonts.includes("Inter"));
});

test("palette mapping picks the saturated brand and stays contrast-valid", () => {
  const ev = extractDesignEvidence(HTML, [CSS]);
  const palette = paletteFromEvidence(ev);
  assert.ok(palette);
  assert.equal(palette.brand, "#b3541e");
  assert.equal(validatePalette(palette).ok, true);
});

test("palette mapping returns null when no saturated color exists", () => {
  const ev = extractDesignEvidence("<style>body{background:#ffffff;color:#333333}</style>", []);
  assert.equal(paletteFromEvidence(ev), null);
});

test("fonts map onto the nearest curated pairing", () => {
  assert.deepEqual(fontsFromEvidence(["Fraunces", "Inter"]), { display: "editorial-serif", body: "Inter" });
  assert.equal(fontsFromEvidence(["Comic Sans MS"]), null);
});

test("fetchReferenceDesign works off a stub fetch and never fetches private URLs", async () => {
  let fetched = 0;
  const stub = async (url) => {
    fetched += 1;
    const isCss = String(url).endsWith("style.css");
    return {
      ok: true,
      status: 200,
      body: null,
      text: async () => (isCss ? CSS : HTML),
    };
  };
  const rd = await fetchReferenceDesign("https://example.com/", { fetchImpl: stub });
  assert.ok(rd && rd.palette && rd.fonts);
  assert.equal(rd.palette.brand, "#b3541e");
  const before = fetched;
  assert.equal(await fetchReferenceDesign("http://localhost/x", { fetchImpl: stub }), null);
  assert.equal(fetched, before);
});

test("applyReferenceDesign overlays palette+fonts and survives dead links", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Ref", businessSummary: "Food." });
  const stub = async () => ({ ok: true, status: 200, body: null, text: async () => HTML });
  const out = await applyReferenceDesign(spec, "https://example.com/", { fetchImpl: stub });
  assert.equal(out.design.palette.brand, "#b3541e");
  assert.equal(out.design.fonts.display, "editorial-serif");
  assert.equal(out.referenceDesign.palette, true);
  const dead = async () => { throw new Error("down"); };
  const untouched = await applyReferenceDesign(spec, "https://example.com/", { fetchImpl: dead });
  assert.equal(untouched, spec);
});

test("alternateDesigns returns the two presets that are not current", () => {
  const spec = enforcePresetDesign(
    buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Alt", businessSummary: "Food." }),
    { businessType: "restaurant" },
  );
  const alts = alternateDesigns(spec, { businessType: "restaurant" });
  assert.equal(alts.length, 2);
  assert.ok(!alts.some((a) => a.id === "warm-local"));
  assert.ok(alts.every((a) => a.design && a.design.palette));
});
