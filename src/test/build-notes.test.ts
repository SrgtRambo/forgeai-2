// Unit tests for the agent-readable build notes
// (backend/src/site/build-notes.js, Brand Motion 2026-12-05): AGENTS.md
// is generated from the spec, and its motion notes must name every
// effect the picker can choose — a new effect without a note fails
// here instead of shipping a silent gap in the notes.
import { describe, expect, it } from "vitest";
import { buildAgentsNotes, MOTION_EFFECT_NOTES } from "../../backend/src/site/build-notes.js";
import { MOTION_EFFECTS, MOTION_EFFECT_DOCS } from "../lib/motion";

function fakeSpec(over: Record<string, unknown> = {}) {
  return {
    meta: { businessName: "Northside Bike Works", tagline: "Same-day repairs." },
    design: {
      palette: { bg: "#faf6ef", surface: "#ffffff", ink: "#22392e", muted: "#6b6a5e", brand: "#0f766e", accent: "#0f766e" },
      fonts: { display: "warm-serif", body: "Source Sans 3" },
      radius: "round",
      density: "airy",
      texture: "paper",
      motionEffects: ["kinetic-type", "scene-assemble", "overshoot"],
    },
    pages: [
      { slug: "index", title: "Home", sections: [{ type: "hero", variant: "centered" }, { type: "feature", variant: "image-left" }] },
      { slug: "about", title: "About", sections: [{ type: "feature", variant: "stacked" }] },
    ],
    ...over,
  };
}

describe("buildAgentsNotes", () => {
  it("names every effect the picker can choose, with the picker's own wording", () => {
    // The two lists are hand-duplicated (the backend is plain JS, the
    // picker is TS) — this pins them together so a new effect that
    // lands in the picker without a note fails the suite.
    expect(Object.keys(MOTION_EFFECT_NOTES).sort()).toEqual([...MOTION_EFFECTS].sort());
    for (const effect of MOTION_EFFECTS) {
      expect(MOTION_EFFECT_NOTES[effect as keyof typeof MOTION_EFFECT_NOTES]).toBe(
        MOTION_EFFECT_DOCS[effect],
      );
    }
  });

  it("states the business, palette, fonts, pages and picked effects from the spec", () => {
    const notes = buildAgentsNotes(fakeSpec());
    expect(notes).toContain("# AGENTS.md — Northside Bike Works");
    expect(notes).toContain("bg #faf6ef");
    expect(notes).toContain("accent #0f766e");
    expect(notes).toContain("warm-serif (display) / Source Sans 3 (body)");
    expect(notes).toContain("`index.html` — Home: hero (centered), feature (image-left)");
    expect(notes).toContain("`about.html` — About: feature (stacked)");
    expect(notes).toContain("scene-assemble: Feature sections assemble in 3D");
    expect(notes).toContain("## Layout");
    expect(notes).toContain("## Motion system");
    expect(notes).toContain("## Rules");
    expect(notes).toContain("prefers-reduced-motion");
    expect(notes).not.toContain("js/store.js");
  });

  it("names the store script on a shop site, and says none were picked when no effects were", () => {
    const storeNotes = buildAgentsNotes(fakeSpec({ store: { products: [] } }));
    expect(storeNotes).toContain("js/store.js");
    const bare = buildAgentsNotes(
      fakeSpec({ design: { ...fakeSpec().design, motionEffects: [] } }),
    );
    expect(bare).toContain("(none picked for this site)");
  });
});
