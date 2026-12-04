// Hero section.
// Variants: split-image (text left, image right), full-bleed (image background, text overlay with scrim), editorial (large heading, offset image, stat row).

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function imgUrl(ctx, id) {
  return (ctx.images && ctx.images[id]) || "";
}
function imageCredit(ctx, id) {
  const c = (ctx.imageCredits && ctx.imageCredits[id]) || {};
  if (!c.photographer) return "";
  return `<p class="image-credit">Photo by ${esc(c.photographer)} on ${c.provider === "unsplash" ? "Unsplash" : c.provider || "Stock"}</p>`;
}

// Hero CTAs, resolved in buildPage from the primary action and the
// sections that actually exist. Renders nothing when no destination
// resolves — a hero with a dead button is worse than one without.
// One primary action per view: the hero renders ONE button (the
// primary). The secondary, when it resolves, is a plain text link
// under the button — never a second button stacked beside it.
function ctaRow(ctx, center = false) {
  const ctas = ctx.ctas;
  if (!ctas || (!ctas.primary && !ctas.secondary)) return "";
  const link = (cta, cls) =>
    `<a href="${esc(cta.href)}" class="btn ${cls}"${cta.focusForm ? ` data-focus-form data-open-booking` : ""}>${esc(cta.label)}</a>`;
  const textLink = (cta) =>
    `<a href="${esc(cta.href)}" class="hero-cta-link"${cta.focusForm ? ` data-focus-form data-open-booking` : ""}>${esc(cta.label)}</a>`;
  return `<div class="hero-ctas${center ? " hero-ctas-center" : ""}">${ctas.primary ? link(ctas.primary, "hero-cta-primary") : ""}${ctas.secondary ? textLink(ctas.secondary) : ""}</div>`;
}

export const type = "hero";
export const variants = {
  centered: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero centered" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <h1 id="hero-heading">${heading}</h1>
          ${body ? `<p class="hero-body">${body}</p>` : ""}
          ${ctaRow(ctx, true)}
          ${hasImage ? `<div class="hero-image"><img src="${esc(url)}" alt="${alt}"${ctx.motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>${imageCredit(ctx, imageId)}` : ""}
        </section>
      `;
    },
    css: `
      .hero.centered { padding:calc(var(--space-unit) * 4) 0 calc(var(--space-unit) * 3); text-align:center; color:var(--ink); background:radial-gradient(ellipse 70% 55% at 50% -5%, color-mix(in srgb, var(--brand) 22%, transparent), transparent 70%), var(--bg); }
      .hero.centered > * { max-width:880px; margin:0 auto; padding:0 var(--space-unit); }
      .hero.centered h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.6rem,6vw,5rem); line-height:1.05; color:var(--ink); }
      .hero.centered .hero-body { margin:0 auto calc(var(--space-unit) * 2); max-width:56ch; }
      .hero.centered .hero-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .hero.centered .hero-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
    `,
  },
  // Compact title hero for catalog pages (shop, collection, product,
  // checkout): a small centered heading and one line of body, not a
  // full-height hero. The centered variant left a tall empty band over
  // the catalog because those pages have no hero image (R27).
  title: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Shop");
      const body = esc(content.body || "");
      return `
        <section class="hero title" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <h1 id="hero-heading">${heading}</h1>
          ${body ? `<p class="hero-body">${body}</p>` : ""}
          ${ctaRow(ctx, true)}
        </section>
      `;
    },
    css: `
      .hero.title { padding:calc(var(--space-unit) * 2.5) 0 calc(var(--space-unit) * 1.5); text-align:center; color:var(--ink); background:var(--bg); }
      .hero.title > * { max-width:880px; margin:0 auto; padding:0 var(--space-unit); }
      .hero.title h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(2rem,4vw,3.2rem); line-height:1.08; color:var(--ink); }
      .hero.title .hero-body { margin:0 auto; max-width:56ch; }
    `,
  },
  "split-image": {
    render(ctx) {
      const { content, palette, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero split-image" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <h1 id="hero-heading">${heading}</h1>
          ${body ? `<p class="hero-body">${body}</p>` : ""}
          ${ctaRow(ctx)}
          ${hasImage ? `<div class="hero-image"><img src="${esc(url)}" alt="${alt}"${ctx.motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>${imageCredit(ctx, imageId)}` : ""}
        </section>
      `;
    },
    css: `
      .hero.split-image { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .hero.split-image > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .hero h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.25rem,4.5vw + 1rem,4rem); line-height:1.08; color:var(--ink); }
      .hero-body { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; }
      .hero-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .hero-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) {
        .hero.split-image { display:grid; grid-template-columns:1fr 1fr; gap:calc(var(--space-unit) * 2); align-items:center; }
        .hero-image { margin-top:0; }
      }
    `,
  },
  "full-bleed": {
    render(ctx) {
      const { content, palette, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero full-bleed" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          ${hasImage ? `<div class="hero-bg"><img src="${esc(url)}" alt="${alt}"${ctx.motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>` : ""}
          <div class="hero-content">
            ${imageCredit(ctx, imageId)}
            <h1 id="hero-heading">${heading}</h1>
            ${body ? `<p class="hero-body">${body}</p>` : ""}
            ${ctaRow(ctx, true)}
          </div>
        </section>
      `;
    },
    css: `
      .hero.full-bleed { position:relative; padding:0; overflow:hidden; background:var(--surface); color:var(--ink); }
      .hero-bg { position:absolute; inset:0; z-index:0; }
      .hero-bg img { width:100%; height:100%; object-fit:cover; display:block; }
      .hero-bg::after { content:''; position:absolute; inset:0; background:rgba(0,0,0,0.35); }
      .hero-content { position:relative; z-index:1; padding:calc(var(--space-unit) * 4) var(--space-unit); max-width:1120px; margin:0 auto; text-align:center; }
      .hero-content h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.25rem,4.5vw + 1rem,4rem); line-height:1.08; color:#ffffff; }
      .hero-body { font-family:var(--font-body); margin:0 auto calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:#ffffff; max-width:60ch; }
    `,
  },
  particles: {
    // Full-bleed hero plus a canvas layer of slow floating dust in the
    // brand/accent colors (app.js animates it). The canvas is emitted
    // only when the spec allows motion; otherwise this renders exactly
    // like full-bleed. Technique adapted from a Code Wars CSS reel.
    render(ctx) {
      const { content, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero particles" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          ${hasImage ? `<div class="hero-bg"><img src="${esc(url)}" alt="${alt}"${ctx.motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>` : ""}
          ${motion === "subtle" ? `<canvas class="hero-particles" aria-hidden="true"></canvas>` : ""}
          <div class="hero-content">
            ${imageCredit(ctx, imageId)}
            <h1 id="hero-heading">${heading}</h1>
            ${body ? `<p class="hero-body">${body}</p>` : ""}
            ${ctaRow(ctx, true)}
          </div>
        </section>
      `;
    },
    css: `
      .hero.particles { position:relative; padding:0; overflow:hidden; background:var(--surface); color:var(--ink); }
      .hero.particles .hero-bg { position:absolute; inset:0; z-index:0; }
      .hero.particles .hero-bg img { width:100%; height:100%; object-fit:cover; display:block; }
      .hero.particles .hero-bg::after { content:''; position:absolute; inset:0; background:rgba(0,0,0,0.35); }
      .hero-particles { position:absolute; inset:0; z-index:1; width:100%; height:100%; pointer-events:none; }
      .hero.particles .hero-content { position:relative; z-index:2; padding:calc(var(--space-unit) * 4) var(--space-unit); max-width:1120px; margin:0 auto; text-align:center; }
      .hero.particles .hero-content h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.25rem,4.5vw + 1rem,4rem); line-height:1.08; color:#ffffff; text-shadow:0 2px 30px var(--glow); }
      .hero.particles .hero-body { font-family:var(--font-body); margin:0 auto; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:#ffffff; max-width:60ch; }
    `,
  },
  editorial: {
    render(ctx) {
      const { content, palette, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const stat = esc(content.stat || "");
      const statLabel = esc(content.statLabel || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero editorial" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <h1 id="hero-heading">${heading}</h1>
          ${body ? `<p class="hero-body">${body}</p>` : ""}
          ${stat ? `<div class="hero-stat"><strong>${stat}</strong><span>${statLabel}</span></div>` : ""}
          ${ctaRow(ctx)}
          ${hasImage ? `<div class="hero-image"><img src="${esc(url)}" alt="${alt}"${ctx.motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>${imageCredit(ctx, imageId)}` : ""}
        </section>
      `;
    },
    css: `
      .hero.editorial { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .hero.editorial > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .hero h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.6rem,6vw,5rem); line-height:1.1; color:var(--ink); }
      .hero-body { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1.5); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:55ch; }
      .hero-stat { margin:calc(var(--space-unit) * 2) 0; padding:calc(var(--space-unit) * 1.25); background:var(--surface); border-radius:var(--radius); text-align:center; }
      .hero-stat strong { font-family:var(--font-display); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--brand); display:block; }
      .hero-stat span { font-family:var(--font-body); color:var(--muted); font-size:clamp(0.85rem,1vw + 0.25rem,1rem); }
      .hero-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .hero-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) {
        .hero.editorial { display:grid; grid-template-columns:1fr 320px; gap:calc(var(--space-unit) * 3); align-items:start; }
        .hero-image { margin-top:0; }
      }
    `,
  },
  scenes: {
    // Scroll-scrubbed storybook hero, adapted from a SmartDuke Studio
    // demo: a tall section with a sticky stage; scrolling crossfades
    // between scenes (image + headline per stage). content.items[] =
    // { heading, body, imageId, imageAlt }; without items it falls back
    // to a single scene from the hero content. Motion off (or a single
    // scene) renders just the first scene at normal hero height.
    render(ctx) {
      const { content, density, radius: rad, motion } = ctx;
      const rawItems = Array.isArray(content.items) && content.items.length ? content.items : [content];
      const stages = rawItems
        .map((item) => {
          const imageId = item.imageId || "";
          const url = imgUrl(ctx, imageId);
          const alt = esc(item.imageAlt || "");
          return { heading: esc(item.heading || ""), body: esc(item.body || ""), url, alt, hasImage: Boolean(url && alt) };
        })
        .filter((s) => s.heading || s.hasImage);
      if (!stages.length) return "";
      const scrub = motion === "subtle" && stages.length > 1;
      const shown = scrub ? stages : stages.slice(0, 1);
      return `
        <section class="hero scenes${scrub ? " scrub" : ""}" style="--space-unit:${space(density)};--radius:${radius(rad)};${scrub ? `--stages:${stages.length};` : ""}" aria-labelledby="hero-heading">
          <div class="scenes-stage">
            ${shown
              .map(
                (s, i) => `
            <div class="scene${i === 0 ? " active" : ""}">
              ${s.hasImage ? `<div class="scene-bg"><img src="${esc(s.url)}" alt="${s.alt}" loading="lazy" decoding="async"></div>` : ""}
              <div class="scene-content">
                ${i === 0 ? `<h1 id="hero-heading">${s.heading}</h1>` : `<p class="scene-heading">${s.heading}</p>`}
                ${s.body ? `<p class="scene-body">${s.body}</p>` : ""}
                ${i === 0 ? ctaRow(ctx, true) : ""}
              </div>
            </div>`,
              )
              .join("")}
            ${scrub ? `<div class="scenes-dots">${stages.map((_, i) => `<span class="scene-dot${i === 0 ? " active" : ""}"></span>`).join("")}</div>` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .hero.scenes { position:relative; padding:0; background:var(--surface); color:var(--ink); }
      .hero.scenes.scrub { height:calc(var(--stages, 2) * 100vh); }
      .scenes-stage { position:sticky; top:0; height:100vh; overflow:hidden; }
      .hero.scenes:not(.scrub) .scenes-stage { position:relative; height:auto; min-height:70vh; }
      .scene { position:absolute; inset:0; opacity:0; transform:scale(1.05); transition:opacity 0.6s ease, transform 1.4s ease; pointer-events:none; background:linear-gradient(150deg, color-mix(in srgb, var(--brand) 88%, #000000), color-mix(in srgb, var(--accent) 72%, #000000)); }
      .scene:nth-child(3n+2) { background:linear-gradient(150deg, color-mix(in srgb, var(--accent) 80%, #000000), color-mix(in srgb, var(--brand) 78%, #000000)); }
      .scene:nth-child(3n) { background:linear-gradient(150deg, color-mix(in srgb, var(--ink) 88%, #000000), color-mix(in srgb, var(--brand) 65%, #000000)); }
      .scene.active { opacity:1; transform:scale(1); pointer-events:auto; }
      .hero.scenes:not(.scrub) .scene { position:relative; opacity:1; transform:none; }
      .scene-bg { position:absolute; inset:0; }
      .scene-bg img { width:100%; height:100%; object-fit:cover; display:block; }
      .scene-bg::after { content:''; position:absolute; inset:0; background:rgba(0,0,0,0.38); }
      .scene-content { position:relative; z-index:1; height:100%; display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center; padding:calc(var(--space-unit) * 3) var(--space-unit); }
      .scene-content h1, .scene-heading { font-family:var(--font-display); font-size:clamp(2.25rem,5vw + 1rem,4.5rem); line-height:1.05; color:#ffffff; margin:0 0 calc(var(--space-unit) * 1); }
      .scene-body { font-family:var(--font-body); font-size:clamp(1rem,1.25vw + 0.5rem,1.3rem); line-height:1.6; color:#ffffff; max-width:56ch; margin:0; }
      .scenes-dots { position:absolute; bottom:calc(var(--space-unit) * 1.5); left:50%; transform:translateX(-50%); display:flex; gap:0.5rem; z-index:2; }
      .scene-dot { width:0.55rem; height:0.55rem; border-radius:999px; background:rgba(255,255,255,0.4); transition:background 0.3s ease, transform 0.3s ease; }
      .scene-dot.active { background:#ffffff; transform:scale(1.3); }
    `,
  },
  display: {
    // Cinematic luxury hero, after Zakaria Ourhou's layout formulas:
    // dark composition, one big product image, and a headline at fluid
    // display scale overlapping the image edge. Same content shape as
    // the other heroes.
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero display" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <div class="display-inner">
            <h1 id="hero-heading">${heading}</h1>
            ${body ? `<p class="display-body">${body}</p>` : ""}
            ${ctaRow(ctx)}
            ${hasImage ? `<div class="display-image"><img src="${esc(url)}" alt="${alt}"${ctx.motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>${imageCredit(ctx, imageId)}` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .hero.display { padding:calc(var(--space-unit) * 4) 0 calc(var(--space-unit) * 3); background:var(--ink); color:#ffffff; overflow:hidden; }
      .display-inner { max-width:1240px; margin:0 auto; padding:0 var(--space-unit); }
      .hero.display h1 { font-family:var(--font-display); font-size:clamp(3.2rem,12.5vw,11rem); line-height:0.95; letter-spacing:-0.02em; color:#ffffff; margin:0; position:relative; z-index:2; }
      .display-body { font-family:var(--font-body); font-size:clamp(1.05rem,1.4vw + 0.5rem,1.35rem); line-height:1.6; color:#ffffff; opacity:0.85; max-width:52ch; margin:calc(var(--space-unit) * 1.5) 0 0; position:relative; z-index:2; }
      .display-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; }
      .display-image img { width:100%; height:auto; max-height:560px; object-fit:cover; display:block; border-radius:var(--radius); }
      .display-image .image-credit { color:#ffffff; opacity:0.7; }
      @media (min-width:900px) {
        .display-image { width:72%; margin-left:auto; margin-top:-4.5vw; }
      }
    `,
  },
  shader: {
    // Animated WebGL gradient hero: a raw-WebGL fragment shader (no
    // library) paints slow domain-warped noise in the brand/accent
    // colors behind the headline — the moving-gradient look of top
    // SaaS sites. The CSS gradient underneath is always painted, so
    // no-WebGL, motion-off, and reduced-motion visitors still get a
    // finished hero. The canvas is emitted only when the spec allows
    // motion; app.js caps DPR, frame rate, and pauses offscreen.
    render(ctx) {
      const { content, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero shader" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          ${motion === "subtle" ? `<canvas class="hero-shader" aria-hidden="true"></canvas>` : ""}
          <div class="shader-content">
            <h1 id="hero-heading">${heading}</h1>
            ${body ? `<p class="shader-body">${body}</p>` : ""}
            ${ctaRow(ctx, true)}
            ${hasImage ? `<div class="shader-image"><img src="${esc(url)}" alt="${alt}"${motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>${imageCredit(ctx, imageId)}` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .hero.shader { position:relative; padding:calc(var(--space-unit) * 4) 0 calc(var(--space-unit) * 3); overflow:hidden; color:#ffffff; background:linear-gradient(140deg, color-mix(in srgb, var(--brand) 82%, #000000), color-mix(in srgb, var(--accent) 68%, #000000) 55%, color-mix(in srgb, var(--ink) 88%, #000000)); }
      .hero-shader { position:absolute; inset:0; width:100%; height:100%; display:block; opacity:0; transition:opacity 0.9s ease; pointer-events:none; }
      .hero-shader.on { opacity:1; }
      .hero.shader::after { content:''; position:absolute; inset:0; background:linear-gradient(180deg, rgba(0,0,0,0.22), rgba(0,0,0,0.05) 45%, rgba(0,0,0,0.28)); pointer-events:none; }
      .shader-content { position:relative; z-index:1; max-width:920px; margin:0 auto; padding:0 var(--space-unit); text-align:center; }
      .shader-content h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.6rem,6vw,5rem); line-height:1.05; color:#ffffff; text-shadow:0 2px 34px rgba(0,0,0,0.35); }
      .shader-body { font-family:var(--font-body); margin:0 auto; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:#ffffff; max-width:58ch; }
      .shader-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; box-shadow:var(--shadow); }
      .shader-image img { width:100%; height:auto; max-height:460px; object-fit:cover; display:block; border-radius:var(--radius); }
      .shader-image .image-credit { color:#ffffff; opacity:0.75; }
    `,
  },
  depth: {
    // Layered 3D hero: the photo (or a brand panel) sits in a
    // perspective stage with a floating glass stat card in front of
    // it. On fine pointers app.js tilts the whole scene a few degrees
    // and drifts each layer by its data-depth, so the layers separate
    // in space; without JS it is a still, layered composition. The
    // stat card floats gently on its own when motion is allowed.
    render(ctx) {
      const { content, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const stat = esc(content.stat || "");
      const statLabel = esc(content.statLabel || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      const initial = esc((content.heading || "F").trim().charAt(0).toUpperCase() || "F");
      return `
        <section class="hero depth" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <div class="depth-text">
            <h1 id="hero-heading">${heading}</h1>
            ${body ? `<p class="depth-body">${body}</p>` : ""}
            ${ctaRow(ctx)}
          </div>
          <div class="depth-stage" aria-hidden="true">
            <div class="depth-scene">
              <div class="depth-ring" data-depth="0.15"></div>
              <div class="depth-photo" data-depth="0.35">${hasImage ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async">` : `<span class="depth-initial">${initial}</span>`}</div>
              ${stat ? `<div class="depth-card" data-depth="0.8"><strong>${stat}</strong><span>${statLabel}</span></div>` : ""}
            </div>
          </div>
          ${hasImage ? `<span class="sr-only">${alt}</span>` : ""}
        </section>
      `;
    },
    css: `
      .hero.depth { padding:calc(var(--space-unit) * 3) 0; background:radial-gradient(ellipse 60% 50% at 85% 10%, color-mix(in srgb, var(--brand) 16%, transparent), transparent 70%), var(--bg); color:var(--ink); overflow:hidden; }
      .hero.depth > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .depth-text h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.4rem,5vw + 1rem,4.4rem); line-height:1.06; color:var(--ink); }
      .depth-body { font-family:var(--font-body); margin:0; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:52ch; }
      .depth-stage { margin-top:calc(var(--space-unit) * 2); perspective:1100px; }
      .depth-scene { position:relative; transform-style:preserve-3d; max-width:560px; margin:0 auto; }
      .depth-ring { position:absolute; width:62%; aspect-ratio:1; right:-6%; top:-14%; border-radius:50%; background:radial-gradient(circle, transparent 58%, color-mix(in srgb, var(--accent) 55%, transparent) 59%, color-mix(in srgb, var(--accent) 55%, transparent) 66%, transparent 67%); opacity:0.7; }
      .depth-photo { position:relative; border-radius:var(--radius); overflow:hidden; background:linear-gradient(150deg, var(--brand), var(--accent)); box-shadow:var(--shadow); aspect-ratio:4/3; display:flex; align-items:center; justify-content:center; }
      .depth-photo img { width:100%; height:100%; object-fit:cover; display:block; }
      .depth-initial { font-family:var(--font-display); font-size:clamp(4rem,12vw,7rem); color:#ffffff; opacity:0.9; }
      .depth-card { position:absolute; left:-4%; bottom:-7%; transform:translateZ(70px); background:color-mix(in srgb, var(--surface) 82%, transparent); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); border:1px solid color-mix(in srgb, var(--ink) 12%, transparent); border-radius:var(--radius); box-shadow:var(--shadow); padding:calc(var(--space-unit) * 0.9) calc(var(--space-unit) * 1.2); text-align:center; }
      .depth-card strong { font-family:var(--font-display); font-size:clamp(1.4rem,2.2vw + 0.6rem,1.9rem); color:var(--brand); display:block; line-height:1.1; }
      .depth-card span { font-family:var(--font-body); color:var(--muted); font-size:clamp(0.8rem,0.9vw + 0.25rem,0.95rem); }
      @media (min-width:900px) {
        .hero.depth { display:grid; grid-template-columns:1.05fr 0.95fr; gap:calc(var(--space-unit) * 2.5); align-items:center; max-width:1120px; margin:0 auto; padding-left:var(--space-unit); padding-right:var(--space-unit); }
        .hero.depth > * { margin:0; padding:0; }
        .depth-stage { margin-top:0; }
      }
      @media (prefers-reduced-motion: no-preference) {
        .depth-card { animation:depth-float 5.5s ease-in-out infinite; }
        @keyframes depth-float { 0%, 100% { transform:translateZ(70px) translateY(0); } 50% { transform:translateZ(70px) translateY(-9px); } }
      }
    `,
  },
};