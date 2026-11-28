// Testimonials section.
// Variants: quote-large, cards. Only generated when quotes are supplied.

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function sectionId(content) {
  return `testimonials-${esc((content.sectionId || "testimonials").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

export const type = "testimonials";
export const variants = {
  rating: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "What customers say");
      const quotes = Array.isArray(content.quotes) ? content.quotes : [];
      if (!quotes.length) return "";
      const id = sectionId(content);
      const star = (filled) =>
        `<svg class="star${filled ? " filled" : ""}" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"></path></svg>`;
      const stars = (rating) => {
        const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 5)));
        return `<div class="stars" role="img" aria-label="Rated ${n} out of 5">${[0, 1, 2, 3, 4].map((i) => star(i < n)).join("")}</div>`;
      };
      return `
        <section class="testimonials rating" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="rating-grid">
            ${quotes
              .map(
                (q) => `
              <figure class="rating-card">
                ${stars(q.rating)}
                <blockquote>${esc(q.text || "")}</blockquote>
                <figcaption>${esc(q.name || "")}${q.role ? `, ${esc(q.role)}` : ""}</figcaption>
              </figure>
            `,
              )
              .join("")}
          </div>
        </section>
      `;
    },
    css: `
      .testimonials.rating { padding:calc(var(--space-unit) * 3) 0; background:var(--surface); color:var(--ink); }
      .testimonials.rating > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .testimonials.rating h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .rating-grid { display:grid; gap:calc(var(--space-unit) * 1.5); }
      @media (min-width:700px) { .rating-grid { grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); } }
      .rating-card { margin:0; background:var(--bg); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); }
      .stars { display:flex; gap:2px; margin-bottom:calc(var(--space-unit) * 0.75); }
      .star { color:var(--muted); opacity:0.3; fill:currentColor; }
      .star.filled { color:var(--brand); opacity:1; }
      .rating-card blockquote { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1); line-height:1.6; }
      .rating-card figcaption { font-family:var(--font-body); font-weight:600; color:var(--muted); font-size:0.95rem; }
    `,
  },
  "quote-large": {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "What people say");
      const quotes = Array.isArray(content.quotes) ? content.quotes : [];
      if (!quotes.length) return "";
      const id = sectionId(content);
      return `
        <section class="testimonials quote-large" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="testimonials-wrap">
            ${quotes.map((q) => `<blockquote class="quote"><p>${esc(q.text || q.quote || "")}</p><p class="quote-author">${esc(q.name || "")}${q.role ? `, ${esc(q.role)}` : ""}</p></blockquote>`).join("")}
          </div>
        </section>
      `;
    },
    css: `
      .testimonials.quote-large { padding:calc(var(--space-unit) * 3) 0; background:var(--surface); color:var(--ink); }
      .testimonials.quote-large > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .testimonials h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .testimonials-wrap { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 1.5); }
      blockquote.quote { margin:0; padding:calc(var(--space-unit) * 1.5); border-left:4px solid var(--brand); background:var(--bg); border-radius:0 var(--radius) var(--radius) 0; }
      blockquote.quote p { font-family:var(--font-display); font-style:italic; margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.1rem,1.25vw + 0.4rem,1.25rem); color:var(--ink); }
      .quote-author { font-family:var(--font-body); margin:0; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--muted); }
    `,
  },
  cards: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "What people say");
      const quotes = Array.isArray(content.quotes) ? content.quotes : [];
      if (!quotes.length) return "";
      const id = sectionId(content);
      return `
        <section class="testimonials cards" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="testimonials-grid">
            ${quotes
              .map(
                (q) => `
              <article class="testimonial-card">
                <p class="testimonial-text">${esc(q.text || q.quote || "")}</p>
                <p class="testimonial-author">${esc(q.name || "")}</p>
                ${q.role ? `<p class="testimonial-role">${esc(q.role)}</p>` : ""}
              </article>
            `,
              )
              .join("")}
          </div>
        </section>
      `;
    },
    css: `
      .testimonials.cards { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .testimonials.cards > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .testimonials h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .testimonials-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:calc(var(--space-unit) * 1.5); }
      .testimonial-card { background:var(--surface); border:1px solid var(--muted); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); }
      .testimonial-text { font-family:var(--font-body); font-style:italic; margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(0.95rem,1.1vw + 0.4rem,1.1rem); line-height:1.5; color:var(--ink); }
      .testimonial-author { font-family:var(--font-display); margin:0 0 0.25rem; font-size:clamp(1rem,1vw + 0.4rem,1.1rem); color:var(--ink); }
      .testimonial-role { font-family:var(--font-body); margin:0; font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); color:var(--muted); }
    `,
  },
  // Autoplay carousel, driven by the effects kit (fx-kit.js). One quote per
  // slide; autoplay pauses on hover/focus and stops once the visitor takes
  // control. Dots are built by the kit script; prev/next are in the markup.
  carousel: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "What people say");
      const quotes = Array.isArray(content.quotes) ? content.quotes : [];
      if (!quotes.length) return "";
      const id = sectionId(content);
      return `
        <section class="testimonials carousel" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="fx-carousel" role="region" aria-roledescription="carousel" aria-label="${heading}">
            <div class="fx-carousel-track">
              ${quotes
                .map(
                  (q) => `
                <figure class="fx-carousel-slide">
                  <blockquote class="testimonial-text">${esc(q.text || q.quote || "")}</blockquote>
                  <figcaption class="testimonial-author">${esc(q.name || "")}${q.role ? `, ${esc(q.role)}` : ""}</figcaption>
                </figure>
              `,
                )
                .join("")}
            </div>
            <div class="fx-carousel-controls">
              <button type="button" class="fx-carousel-btn fx-carousel-prev" aria-label="Previous testimonial">‹</button>
              <div class="fx-carousel-dots" role="tablist" aria-label="Choose testimonial"></div>
              <button type="button" class="fx-carousel-btn fx-carousel-next" aria-label="Next testimonial">›</button>
            </div>
          </div>
        </section>
      `;
    },
    css: `
      .testimonials.carousel { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .testimonials.carousel > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .testimonials.carousel h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .testimonials.carousel .fx-carousel-slide { text-align:center; padding:0 calc(var(--space-unit) * 1.5); margin:0; }
      .testimonials.carousel .testimonial-text { font-family:var(--font-display); font-style:italic; margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.1rem,1.25vw + 0.4rem,1.25rem); line-height:1.5; color:var(--ink); }
      .testimonials.carousel .testimonial-author { font-family:var(--font-body); font-weight:600; margin:0; color:var(--muted); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .fx-carousel-controls { display:flex; align-items:center; justify-content:center; gap:calc(var(--space-unit) * 1); margin-top:calc(var(--space-unit) * 1.5); }
      .fx-carousel-dots { display:flex; align-items:center; gap:0.5rem; }
      /* Base carousel layout lives here (not in the kit CSS) so the
         slides never render as a broken row when the kit is absent
         (motion "none"). The kit only adds the sliding transition,
         dots and button styling, and the autoplay behaviour. */
      .fx-carousel { overflow:hidden; }
      .fx-carousel-track { display:flex; }
      .fx-carousel-slide { flex:0 0 100%; min-width:0; }
    `,
  },
};
