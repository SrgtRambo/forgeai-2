// Curated motion vocabulary for generated sites (Charles Liu reels,
// 2026-12-02: "20 Motion Design Effects" + "20 Design Terms").
//
// The generator used to ship the same reveal on every site. Now each
// site gets a small set of effects picked deterministically from the
// plan — style, goal and which sections exist — so two businesses
// never move the same way, and no model ever invents an animation
// name or class: the template owns every effect here, the picker only
// chooses among them.
//
// Every effect is implemented in the export template (fx-kit.css /
// build.js); this module only names them and picks them. The converter
// carries the pick on spec.design.motionEffects, build.js adds the
// section classes, and the quality gate (scoreBuilt) verifies the
// picked effects actually landed in the built files.
//
// Deliberately left out: glitch, burst/confetti, liquid face
// distortion, particles everywhere, typewriter, flip — they read as
// gimmicks on a real business site, hide content (flip, typewriter),
// or annoy on repeat viewing. The shared easing is the Cudic
// overshoot spring, which every effect rides on.
import type { PlanSection, SitePlan } from "./site-plan";

/** The effects a generated site may use. Order is the canonical order. */
export const MOTION_EFFECTS = [
  "kinetic-type",
  "parallax",
  "mask-reveal",
  "count-up",
  "pop-in",
  "light-sweep",
  "line-draw",
  "stagger",
  "overshoot",
  "hero-zoom",
  "scene-assemble",
] as const;
export type MotionEffect = (typeof MOTION_EFFECTS)[number];

/** What each effect does and where it lands (kept with the catalog so
 *  the picker, the renderer and the gate cannot drift apart). */
export const MOTION_EFFECT_DOCS: Record<MotionEffect, string> = {
  "kinetic-type": "Hero headline rises word by word on load (app.js splitter).",
  parallax: "Hero photo drifts as you scroll away (data-parallax).",
  "mask-reveal": "Hero photo opens in a growing circle as its section reveals.",
  "count-up": "Stats values count up from zero when scrolled into view (data-count).",
  "pop-in": "Gallery photos pop in at a small scale as their section reveals.",
  "light-sweep": "A single shine sweeps the primary button once, when its section reveals.",
  "line-draw": "A rule under the process heading draws itself in as the section reveals.",
  stagger: "Testimonial cards arrive one after another, 90ms apart.",
  overshoot: "The shared Cudic spring easing — one overshoot, then settle — under every effect.",
  "hero-zoom": "Hero photo settles from a slight scale on load (pure CSS), so the entrance reads on a phone at once.",
  // Brand Motion scroll story (2026-12-05): the feature section's
  // layers — photo, heading, body — assemble in 3D as the section
  // scrolls through the viewport, driven by a GSAP ScrollTrigger
  // scrub timeline (fx-kit.js), not a one-shot reveal. The photo
  // swings in from depth, the heading and body follow in sequence;
  // scrolling back reverses the build. Starting states are set in JS
  // only, so reduced motion or no JS leaves the finished section.
  "scene-assemble": "Feature sections assemble in 3D as you scroll through them — photo swings in from depth, heading and body follow (scrubbed timeline).",
};

const LEADING_NUMBER = /^[\d,]+(?:\.\d+)?/;
const isPhoto = (s: PlanSection) => s.image?.kind === "photo";
const photoItems = (s: PlanSection) => s.items.filter((i) => i.image?.kind === "photo");

/** Pick the site's motion set from the plan alone — pure and
 *  deterministic, so the converter, the preview and the gate agree.
 *  kinetic-type and overshoot ship on every site; scene-assemble
 *  ships whenever the plan has an about section (the converter
 *  renders it as a feature section); the rest only when the plan
 *  has the section that carries them. hero-zoom is the
 *  phone-first entrance: the hero photo settles from a slight scale on
 *  load (pure CSS, no JS library needed), so the effect reads at 390px
 *  the moment the page opens instead of only on desktop scroll. */
export function pickMotionEffects(plan: SitePlan): MotionEffect[] {
  const sections = plan.pages.flatMap((p) => p.sections);
  const hero = sections.find((s) => s.type === "hero");
  const heroPhoto = hero && isPhoto(hero);
  const gallery = sections.filter((s) => s.type === "gallery" || s.type === "portfolio");
  const galleryPhotos = gallery.flatMap(photoItems).length;
  const testimonials = sections.filter((s) => s.type === "testimonials");
  const quotes = testimonials.flatMap((s) => s.items).filter((i) => i.text).length;
  const hasProcess = sections.some((s) => s.type === "process");
  // Hours sections become stats rows in the converter, and the stats
  // renderer counts a value up when it starts with a number ("7:30–
  // 18:00" counts from 7) — so the effect applies when any hours
  // item starts with a digit.
  const hoursCountable = sections
    .filter((s) => s.type === "hours")
    .flatMap((s) => s.items)
    .some((i) => LEADING_NUMBER.test(i.text.trim()));

  const picked = new Set<MotionEffect>(["kinetic-type", "overshoot"]);
  // Scroll story (Brand Motion, 2026-12-05): an about section becomes
  // a feature section in the converter, and the feature is the
  // section whose layers assemble as you scroll — photo, heading,
  // body, in sequence. Picked whenever the plan has one, so the
  // scroll story is a signature of the generator like kinetic-type
  // is on load; the other effects still vary per site.
  if (sections.some((s) => s.type === "about")) picked.add("scene-assemble");
  if (heroPhoto) {
    picked.add("parallax");
    picked.add("mask-reveal");
    picked.add("hero-zoom");
  }
  if (hoursCountable) picked.add("count-up");
  if (galleryPhotos >= 3) picked.add("pop-in");
  if (plan.style === "bold" || plan.style === "elegant") picked.add("light-sweep");
  if (hasProcess) picked.add("line-draw");
  if (quotes >= 3) picked.add("stagger");
  return MOTION_EFFECTS.filter((e) => picked.has(e));
}
