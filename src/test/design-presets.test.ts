// Design presets: every preset's palette must pass WCAG contrast
// validation, and the variety presets (2026-12-03) must keep the
// house rules — a warm paper ground and ONE signal hue (brand and
// accent are the same hue at two depths), so a new direction never
// smuggles in a second signal colour.
import { describe, expect, it } from "vitest";
import { DESIGN_PRESETS, PRESET_IDS } from "../../backend/src/site/design/presets";
import { validatePalette } from "../../backend/src/site/design/palette";

describe("design presets", () => {
  it("has nine presets, including the three variety directions", () => {
    expect(PRESET_IDS).toHaveLength(9);
    for (const id of ["paper-editorial", "market-pop", "sage-calm"]) {
      expect(PRESET_IDS).toContain(id);
    }
  });

  it("passes palette validation for every preset", () => {
    for (const id of PRESET_IDS) {
      const result = validatePalette(DESIGN_PRESETS[id]!.palette);
      expect(result.errors, `${id}: ${result.errors.join("; ")}`).toEqual([]);
      expect(result.ok).toBe(true);
    }
  });

  it("keeps the variety presets on warm paper with one signal hue", () => {
    // Brand and accent are the same hue at two depths: convert to
    // HSL and compare the hue within a small tolerance.
    const hueOf = (hex: string): number => {
      const parts = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const r = parts[0]!;
      const g = parts[1]!;
      const b = parts[2]!;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max === min) return 0;
      const d = max - min;
      const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return h * 60;
    };
    for (const id of ["paper-editorial", "market-pop", "sage-calm"]) {
      const palette = DESIGN_PRESETS[id]!.palette;
      // Warm paper ground: bright, and red >= blue (warm, not cold).
      const bg = palette.bg;
      const bgParts = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
      const r = bgParts[0]!;
      const b = bgParts[2]!;
      expect(r).toBeGreaterThanOrEqual(240);
      expect(r).toBeGreaterThanOrEqual(b);
      const hueGap = Math.abs(hueOf(palette.brand) - hueOf(palette.accent));
      expect(hueGap).toBeLessThan(12);
      expect(palette.brand).not.toBe(palette.accent);
    }
  });

  it("gives the three variety presets genuinely different looks", () => {
    const presets = ["paper-editorial", "market-pop", "sage-calm"].map((id) => DESIGN_PRESETS[id]!);
    const displays = new Set(presets.map((p) => p.fonts.display));
    expect(displays.size).toBe(3);
    const brands = new Set(presets.map((p) => p.palette.brand));
    expect(brands.size).toBe(3);
    const radii = new Set(presets.map((p) => p.radius));
    expect(radii.size).toBeGreaterThan(1);
  });
});
