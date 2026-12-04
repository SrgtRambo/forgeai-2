import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { meanLuminance } from "../lib/photo-luminance.server";

// R10: the hero picker measures candidate brightness with a
// dependency-free estimator — validated here against PIL's full decode
// (ground truth measured 2026-12-04 on the same files).
const fixture = (name: string) =>
  new Uint8Array(readFileSync(`src/test/fixtures/${name}`));

describe("meanLuminance", () => {
  it("measures the dark store hero at ~43 (PIL 42.8)", () => {
    expect(meanLuminance(fixture("monstera-dark.jpg"))).toBeCloseTo(43, -1);
  });
  it("measures the near-black pothos at ~17 (PIL 16.7)", () => {
    expect(meanLuminance(fixture("pothos-dark.jpg"))).toBeCloseTo(17, -1);
  });
  it("measures a bright product photo at ~105 (PIL 104.9)", () => {
    expect(meanLuminance(fixture("snake-plant.jpg"))).toBeCloseTo(105, -1);
  });
  it("measures a bright hero candidate at ~177 (PIL 176.9)", () => {
    expect(meanLuminance(fixture("plant-food.jpg"))).toBeCloseTo(177, -1);
  });
  it("measures PNGs exactly (RGB and grayscale)", () => {
    expect(meanLuminance(fixture("grey200.png"))).toBe(200);
    expect(meanLuminance(fixture("grey30.png"))).toBe(30);
    expect(meanLuminance(fixture("grey120.png"))).toBe(120);
  });
  it("measures progressive JPEGs too, from the DC scan (PIL ground truth)", () => {
    // The PIL progressive fixture is the bright snake plant (~105).
    expect(meanLuminance(fixture("progressive.jpg"))).toBeCloseTo(105, -1);
    // Real progressive thumbnails from the live store regen: the
    // dark monstera product photo (43) and the near-black one (22)
    // are exactly the files the floor must catch — before the DC-scan
    // support they measured null and sailed through fail-open.
    expect(meanLuminance(fixture("progressive-50.jpg"))).toBeCloseTo(50, -1);
    expect(meanLuminance(fixture("progressive-43.jpg"))).toBeCloseTo(43, -1);
    expect(meanLuminance(fixture("progressive-59.jpg"))).toBeCloseTo(59, -1);
    expect(meanLuminance(fixture("progressive-22.jpg"))).toBeCloseTo(22, -1);
  });
  it("fails open on anything it cannot decode", () => {
    expect(meanLuminance(new Uint8Array([]))).toBeNull();
    expect(meanLuminance(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    // GIF header: not a supported format.
    expect(
      meanLuminance(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])),
    ).toBeNull();
    // Truncated JPEG (SOI + a partial DQT segment).
    expect(
      meanLuminance(
        new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, 1, 2]),
      ),
    ).toBeNull();
    // A JPEG header with no scan data.
    const noScan = fixture("monstera-dark.jpg").slice(0, 200);
    expect(meanLuminance(noScan)).toBeNull();
  });
});
