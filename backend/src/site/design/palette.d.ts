// Types for the plain-JS palette validation (./palette.js), so
// TypeScript callers in src/ can import it. The .js file stays the
// single source of truth; this file only describes its exports.
import type { DesignPalette } from "./presets";
export function contrastRatio(color1: string, color2: string): number;
export function validatePalette(palette: DesignPalette): {
  ok: boolean;
  errors: string[];
  adjustments: Array<{ role: string; reason: string; current: string }>;
};
export function repairPalette(palette: DesignPalette): DesignPalette;
