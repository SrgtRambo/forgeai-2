# Design Presets for the Site Generator

Four ready-made design presets expressed in the spec's own design vocabulary
(`spec.design` in `backend/src/site/spec.js`), so they drop into the existing
pipeline with no new concepts:

- `palette` uses the six roles from `design/palette.js` (bg, surface, ink, muted, brand, accent)
- `fonts.display` is a pairing id from `design/fonts.js`; `fonts.body` is that pairing's body font
- `radius` is sharp | soft | round, `density` is compact | regular | airy (`design/tokens.js`)

Every palette below was run through the WCAG math in `design/palette.js` and
passes all of its contrast rules (ink on bg ≥ 4.5, ink on surface ≥ 4.5,
muted on bg ≥ 4.5, brand on bg ≥ 3, bg ≠ surface). Ratios are listed per preset.

Suggested home: `backend/src/site/design/presets.js`, selected at the
analysis/spec step.

**Status (2026-11-23): implemented.** presets.js ships the four presets;
build-spec-from-analysis.js falls back to warm-local; the analyzer prompts
steer the model to start from a preset; hero type scale is raised;
`feature: bento` exists; scroll-reveal motion is implemented in build.js;
tokens.js differentiates the radius scale, resolves body font names to real
stacks, and picks the shadow by palette darkness; `design.fonts.mono` is
validated in spec.js. Site test files: 117/117 passing. The analyzer's free-form palette proposal stays available
for customers who bring their own brand colors (`derivePalette` already
handles that path); presets are the default when they don't.

## The presets

```js
export const DESIGN_PRESETS = {
  // Consumer brands, food/drink, fitness, creators — the dark, bold look.
  "midnight-bold": {
    palette: { bg: "#0a0a0b", surface: "#141416", ink: "#fafaf9", muted: "#a3a3ab", brand: "#c8f04a", accent: "#57c7ff" },
    fonts: { display: "modern-grotesk", body: "Inter" },
    radius: "round", density: "airy", motion: "subtle",
    // contrast: ink/bg 18.95, ink/surface 17.62, muted/bg 7.90, brand/bg 15.10
  },
  // Professional services, clinics, finance, B2B — light and trustworthy.
  "clean-studio": {
    palette: { bg: "#ffffff", surface: "#f6f6f3", ink: "#131311", muted: "#5c5c58", brand: "#1e4d3b", accent: "#b07d2b" },
    fonts: { display: "editorial-serif", body: "Inter" },
    radius: "soft", density: "airy", motion: "subtle",
    // contrast: ink/bg 18.60, ink/surface 17.18, muted/bg 6.72, brand/bg 9.63
  },
  // Cafes, bakeries, salons, shops, trades — warm cream instead of white.
  "warm-local": {
    palette: { bg: "#faf6ef", surface: "#ffffff", ink: "#22392e", muted: "#6b6a5e", brand: "#c4502b", accent: "#315c46" },
    fonts: { display: "warm-serif", body: "Source Sans 3" },
    radius: "round", density: "regular", motion: "subtle",
    // contrast: ink/bg 11.52, ink/surface 12.41, muted/bg 5.07, brand/bg 4.30
  },
  // Dashboards and CRUD tools (the saas archetype) — dense, dark, functional.
  "app-dashboard": {
    palette: { bg: "#0f1115", surface: "#171a21", ink: "#eef0f4", muted: "#8b93a3", brand: "#6e8cff", accent: "#3fb97c" },
    fonts: { display: "refined-sans", body: "Manrope" },
    radius: "sharp", density: "compact", motion: "subtle",
    // contrast: ink/bg 16.56, ink/surface 15.26, muted/bg 6.12, brand/bg 6.17
  },
};
```

Default by archetype/business type: website (consumer) → midnight-bold,
website (local service) → warm-local, restaurant → warm-local,
services → clean-studio, saas → app-dashboard.

## Section mapping (pack patterns → `site/catalog.js`)

| Pattern | Catalog type / variant | Notes |
|---|---|---|
| Sticky nav | nav: split (default), centered, minimal | Add scroll-state styling (surface + blur after scroll) in nav CSS |
| Hero, oversized type | hero: editorial | Closest to the big-type look; see gap 1 |
| Hero, split | hero: split-image | Maps to the pack's Hero B |
| Hero, photo-first | hero: full-bleed | Scrim already implemented |
| Proof strip / stats | stats: band (or row) | Numbers only — never invent brand logos |
| Features, bento grid | — | **Missing.** See gap 2 |
| Features, single | feature: image-left / image-right / stacked | Alternate left/right down the page |
| Services | services: alternating-rows (default), grid-cards, numbered-list | Prefer alternating-rows; grid-cards is the most template-looking variant |
| Process | process: steps-horizontal / steps-vertical | No pack equivalent needed |
| Team | team: photo-cards (default), initial-cards | Real photos beat initials |
| Gallery | gallery: masonry / grid | Consistent aspect per gallery |
| Menu / price list | menu: two-column-list (dotted leaders), categories-tabs | |
| Pricing | pricing: three-tier (highlight middle), single-plan | |
| Testimonials | testimonials: cards (default), quote-large for one strong quote | |
| FAQ | faq: accordion | Already native-details style |
| Booking | booking: inline-form | |
| Contact | contact: form-split (default), form-centered | |
| CTA band | cta: band (default), card | |
| Footer | footer: columns (default), minimal | Local businesses: hours/address belong here as real content |

## Gaps found while mapping (all fixed 2026-11-23)

1. **Hero type scale is capped low.** `sections/hero.js` tops out at
   `clamp(1.75rem, 3vw + 1rem, 3rem)` (3.5rem for editorial). The designed
   look needs headlines up to ~5rem: raise editorial to
   `clamp(2.6rem, 6vw, 5rem)` with line-height 1.02–1.1, and split-image /
   full-bleed to ~4rem. This is the single biggest visual difference.
2. **No bento feature variant.** `feature` only does single image+text
   layouts. A `feature: bento` variant (one large cell + 3–4 small cells,
   surface backgrounds, SVG icon per cell) is the pattern that most kills
   the "identical cards" template look.
3. **`motion` is plumbed but unused.** Section renderers receive
   `ctx.motion` and ignore it. Implement once in the page shell CSS:
   IntersectionObserver fade/slide reveals + hover lifts, gated on
   `prefers-reduced-motion`. CSS-only, no libraries.
4. **Radius tokens don't differentiate.** `design/tokens.js` sets
   `--radius-sm`, `--radius-md`, and `--radius-lg` all to the same value,
   and `--shadow` is hardcoded. Derive sm/md/lg as steps around the base
   radius and pick the shadow per preset darkness.
5. **The fallback palette is the template tell.** When the analyzer proposes
   no palette, `build-spec-from-analysis.js` (and the `tokens.js` defaults)
   fall back to brand `#0066cc` on white — the default-blue look the banned
   list exists to prevent in copy. Swap the fallback to the **warm-local**
   preset so even a no-input generation starts from a designed base.
6. **No mono-for-numbers option.** Font pairings lock display+body together,
   so dashboards can't set numbers/IDs in JetBrains Mono without misusing
   the `tech-mono-accent` pairing for the whole UI. A third optional
   `fonts.mono` role would fix it.

## QA mapping

The pack's design checks land on infrastructure that already exists:

- "Preset applied" → assert the generated `:root` block matches the chosen
  preset's tokens (compare against `rootVariables()` output).
- "No template tells" → `design/banned.js` already scans copy; extend the
  same validator pass to check the fallback palette is not in use and no
  placeholder image slots render empty.
- "Responsive pass" → the Playwright QA gate: render at 360px, assert no
  horizontal overflow and that the nav collapses.
- "Kit discipline" (components restyled to preset, 3D lazy-loaded with a
  static fallback) → applies to generated app archetypes; add as checks
  beside the existing audit endpoints when component kits are adopted.

Full preset rationale, section recipes, and imagery rules: the companion
"Forge design preset pack" document (kept with the Forge goal files).
