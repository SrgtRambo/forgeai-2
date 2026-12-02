// Types for the plain-JS design presets (./presets.js), so TypeScript
// callers in src/ can import them. The .js file stays the single source
// of truth; this file only describes its exports.
export interface DesignPalette {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  brand: string;
  accent: string;
}
export interface DesignFonts {
  display: string;
  body: string;
  mono?: string;
}
export interface DesignPreset {
  palette: DesignPalette;
  fonts: DesignFonts;
  radius: "sharp" | "soft" | "round";
  density: "compact" | "regular" | "airy";
  motion: "none" | "subtle";
  imageStyle: "natural" | "warm" | "bright" | "moody" | "monochrome";
  texture?: string;
}
export interface SpecDesign {
  palette: DesignPalette;
  fonts: DesignFonts;
  radius: "sharp" | "soft" | "round";
  density: "compact" | "regular" | "airy";
  motion: "none" | "subtle";
  imageStyle: "natural" | "warm" | "bright" | "moody" | "monochrome";
  texture?: string;
  /** Curated motion vocabulary picked for this site (see src/lib/motion.ts);
   *  build.js adds the section classes, the gate verifies they landed. */
  motionEffects?: string[];
}
export const DESIGN_PRESETS: Record<string, DesignPreset>;
export const PRESET_IDS: string[];
export function getPreset(id: string): DesignPreset | null;
export function defaultPresetFor(options?: {
  businessType?: string;
  archetype?: string;
}): DesignPreset;
export function presetDesign(preset: DesignPreset): SpecDesign;
export function hasBrandColors(brandColors: unknown): boolean;
export function enforcePresetDesign(
  spec: Record<string, unknown>,
  options?: { businessType?: string; brandColors?: unknown },
): Record<string, unknown>;
