import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Redesign 2026-12-02 (Jones: "no black and or purple"): the Forge AI
// product UI is a light warm-paper system with a single teal signal
// color. These guards fail the build if a black or purple value creeps
// back into the design tokens or the Studio/landing markup. The
// generated-site preview (src/components/site-preview.tsx) is excluded
// on purpose: a generated site may use any palette its owner picks,
// including violet or a dark theme.

function block(css: string, start: string): string {
  const i = css.indexOf(start);
  const j = css.indexOf("}", i);
  return css.slice(i, j);
}

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...tsxFiles(path));
    else if (path.endsWith(".tsx")) out.push(path);
  }
  return out;
}

describe("redesign: no black, no purple in the Forge AI UI", () => {
  const css = readFileSync("src/styles.css", "utf8");
  const root = block(css, ":root {");
  const landing = block(css, ".landing {");

  it("design tokens are warm paper + teal, with no black or purple values", () => {
    for (const [name, section] of [
      [":root", root],
      [".landing", landing],
    ] as const) {
      // Old hues: 268/285 indigo-violet, 277 indigo, 292 violet.
      expect(section, `${name} must not use the old purple/indigo hues`).not.toMatch(
        /oklch\([^)]* (26[0-9]|27[0-9]|28[0-9]|29[0-9]|30[0-9])\b/,
      );
      // Near-black backgrounds (the old 0.13–0.16 lightness).
      expect(section, `${name} must not use near-black backgrounds`).not.toMatch(
        /oklch\(0\.1[0-9]/,
      );
      expect(section, `${name} must not contain the old dark hex values`).not.toMatch(
        /#0a0a0f|#1a1a2e|#6366f1|#8b5cf6/,
      );
    }
    expect(root).toContain("--primary: oklch(0.53 0.105 178)");
    expect(root).toContain("--background: oklch(0.975 0.008 75)");
    expect(root).toContain("--foreground: oklch(0.27 0.012 60)");
  });

  it("the app does not force dark mode", () => {
    const rootTsx = readFileSync("src/routes/__root.tsx", "utf8");
    expect(rootTsx).not.toContain('className="dark"');
  });

  it("Studio, landing and route markup uses no black or purple classes", () => {
    const dirs = [
      "src/components/studio",
      "src/components/landing",
      "src/routes",
      "src/components/app-nav.tsx",
      "src/components/forge-logo.tsx",
    ];
    const files = dirs.flatMap((d) => (d.endsWith(".tsx") ? [d] : tsxFiles(d)));
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      const hits = src.match(/bg-black|text-black|border-black|#000|-(purple|violet|indigo|fuchsia)-[0-9]+/g);
      if (hits) bad.push(`${f}: ${[...new Set(hits)].join(", ")}`);
    }
    expect(bad).toEqual([]);
  });
});
