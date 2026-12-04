// Booking section.
// Variant: inline-form (date, time, party or service, name, contact).
// The form opens in a modal (<dialog>) when the visitor hits a
// "Book now" CTA — hero, nav, CTA band, or this section's own button
// — instead of scrolling to the bottom of the page (2026-12-01).
// The section itself renders as a CTA band; the form lives in the
// dialog and nowhere else, so there is exactly one form with one set
// of ids. With a site key the form POSTs to the Forge AI submissions
// API (window.FORGE_SITE, see build.js); without one submissions save
// to localStorage and the success message is honest about that
// (see cta-targets.js). The variant key stays "inline-form" — saved
// drafts reference it.

import { honeypotFieldHtml, resolveSuccessMessage, turnstileWidgetHtml } from "../cta-targets.js";

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function sectionId(content) {
  return esc((content.sectionId || "booking").toLowerCase().replace(/[^a-z0-9]+/g, "-"));
}

export const type = "booking";
export const variants = {
  "inline-form": {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Book an appointment");
      const body = esc(content.body || "");
      const form = content.form || {};
      const id = sectionId(content);
      const fields = [
        { name: "bookingDate", label: "Date", type: "date", required: true },
        { name: "bookingTime", label: "Time", type: "time", required: true },
        // Party size is a restaurant field: a bike shop, salon or
        // plumber asking "Party size" reads as a template leak (the
        // audit caught it on a bike-repair booking). The converter
        // passes partySize: false unless the business is a restaurant
        // or hospitality; when it is, the label is the plan's own.
        ...(content.partySize === false
          ? []
          : [
              {
                name: "partySize",
                label: content.partyLabel || "Party size",
                type: "select",
                required: true,
                options: ["1", "2", "3", "4", "5", "6+"],
              },
            ]),
        {
          name: "service",
          label: content.serviceLabel || "Service",
          type: "select",
          required: false,
          options: (content.services || []).slice(0, 8),
        },
        { name: "customerName", label: "Your name", type: "text", required: true },
        { name: "customerContact", label: "Phone or email", type: "tel", required: true },
      ];
      return `
        <section class="booking inline-form" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          ${body ? `<p class="booking-body">${body}</p>` : ""}
          <div class="booking-band">
            <a href="#${id}" data-open-booking class="btn booking-open-btn">${esc(form.openLabel || "Book now")}</a>
          </div>
          <dialog id="${id}-modal" class="booking-modal" aria-labelledby="${id}-modal-heading">
            <div class="booking-modal-inner">
              <button type="button" class="booking-modal-close" aria-label="Close booking form">&times;</button>
              <h2 id="${id}-modal-heading">${heading}</h2>
              <form id="${id}-form" data-form-type="booking"${ctx.siteKey ? ` data-site-key="${esc(ctx.siteKey)}"` : ""} novalidate>
                ${fields
                  .map((f, i) => {
                    const options =
                      f.type === "select" && Array.isArray(f.options)
                        ? f.options.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")
                        : "";
                    // Availability hint (connectors plan §4.2): only on a
                    // keyed site — app.js fills it when the visitor picks
                    // a date, from GET /api/site/availability. Key-less
                    // builds keep today's plain inputs, no hint, no fetch.
                    const availabilityHint =
                      f.name === "bookingTime" && ctx.siteKey
                        ? `<p id="${id}-form-availability" class="availability-hint" role="status" aria-live="polite" hidden></p>`
                        : "";
                    // enterkeyhint="send" on the last field (mobile-hacks
                    // reel): the phone keyboard shows Send instead of
                    // Return on the final field, and tapping it submits.
                    const enterKeyHint = i === fields.length - 1 ? ` enterkeyhint="send"` : "";
                    return `<div class="form-field"><label for="${id}-${f.name}">${esc(f.label)}</label>${f.type === "select" ? `<select id="${id}-${f.name}" name="${f.name}"${f.required ? " required" : ""}>${options}</select>` : `<input type="${f.type}" id="${id}-${f.name}" name="${f.name}"${f.required ? " required" : ""}${enterKeyHint}>`}</div>${availabilityHint}`;
                  })
                  .join("")}
                ${honeypotFieldHtml(id)}
                    ${turnstileWidgetHtml(ctx.turnstileSiteKey)}
                <button type="submit" class="btn">${esc(form.submitLabel || "Request booking")}</button>
                <p id="${id}-form-message" class="form-message" role="status" aria-live="polite"></p>
              </form>
              <p id="${id}-form-success" class="success-message" hidden>${esc(resolveSuccessMessage(form, "booking", !!ctx.formEndpoint || !!ctx.siteKey))}</p>
            </div>
          </dialog>
        </section>
      `;
    },
    css: `
      .booking.inline-form { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .booking.inline-form > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .booking h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .booking-body { font-family:var(--font-body); margin:0 auto calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; text-align:center; }
      .booking-band { text-align:center; }
      .booking-band .btn { width:auto; min-width:220px; }
      .booking.inline-form > dialog.booking-modal { max-width:560px; width:calc(100% - 2rem); padding:calc(var(--space-unit) * 1.5); border:none; border-radius:var(--radius); background:var(--bg); color:var(--ink); box-shadow:0 24px 64px rgba(0,0,0,0.35); overscroll-behavior:contain; transform-origin:var(--fx-origin-x, 50%) var(--fx-origin-y, 50%); }
      /* Origin-aware (design-terms reel): the dialog grows from the
         button that was tapped — app.js sets --fx-origin-x/y from
         the click point (centre when the keyboard opened it). The
         one shared spring is Cudic's overshoot, never a custom ease.
         overscroll-behavior: contain (mobile-hacks reel) keeps the
         page behind the dialog from scrolling while the dialog does. */
      dialog.booking-modal[open] { animation:fx-modal-in 380ms var(--spring-touch); }
      .booking-modal::backdrop { background:rgba(0,0,0,0.55); }
      .booking-modal-inner { position:relative; }
      .booking-modal h2 { padding-right:2.5rem; }
      .booking-modal-close { position:absolute; top:0; right:0; width:44px; height:44px; padding:0; border:none; border-radius:50%; background:transparent; color:var(--ink); font-size:1.5rem; line-height:1; cursor:pointer; }
      @media (hover: hover) { .booking-modal-close:hover { background:var(--surface); } }
      .booking form { background:var(--surface); border:1px solid var(--muted); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); max-width:520px; margin:0 auto; }
      .form-field { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 0.35); margin-bottom:calc(var(--space-unit) * 1); }
      .form-field label { font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--ink); }
      /* 16px, always (mobile-hacks reel): below 16px an iPhone zooms
         the page the moment a field is focused, and the visitor has
         to pinch back out. */
      .form-field input, .form-field select { font:inherit; padding:0.55rem; border:1px solid var(--muted); border-radius:var(--radius); background:var(--bg); color:var(--ink); font-size:16px; }
      .form-field input:focus-visible, .form-field select:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .form-message { font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); margin-top:calc(var(--space-unit) * 0.75); min-height:1.2em; }
      .availability-hint { font-family:var(--font-body); font-size:clamp(0.85rem,1vw + 0.3rem,0.95rem); line-height:1.5; color:var(--ink); margin-top:calc(var(--space-unit) * -0.5); margin-bottom:calc(var(--space-unit) * 1); }
      .success-message { font-family:var(--font-body); font-weight:600; color:var(--brand); margin-top:calc(var(--space-unit) * 1); text-align:center; }
      .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); border:none; cursor:pointer; width:100%; }
      .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
    `,
  },
};
