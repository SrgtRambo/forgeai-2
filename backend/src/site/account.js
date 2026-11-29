// Customer account UI for generated sites (design doc §2C): sign-up /
// sign-in forms plus a "My bookings" view, rendered on every page of a
// site that has a site key. The forms carry data-form-type="account"
// (see FORM_TYPES in cta-targets.js) so the audit knows they are not
// submissions forms, and app.js handles them separately from the
// contact/booking forms — never through the submissions endpoint.
// Signed-out is the honest default: the forms show until a stored
// token verifies; the token lives in localStorage and is sent as
// Authorization: Bearer to the protected Forge routes only.

function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

export function accountHtml() {
  return `
    <section class="forge-account" aria-labelledby="forge-account-heading">
      <h2 id="forge-account-heading">Your account</h2>
      <p class="forge-account-intro">Create an account to keep track of your bookings with us, or sign in to see the ones you already made.</p>
      <div class="forge-account-signed-out" data-forge-signed-out>
        <form id="forge-signup-form" data-form-type="account">
          <h3>Create an account</h3>
          <label for="forge-signup-email">Email</label>
          <input id="forge-signup-email" name="email" type="email" required autocomplete="email">
          <label for="forge-signup-password">Password</label>
          <input id="forge-signup-password" name="password" type="password" required minlength="8" autocomplete="new-password">
          <p class="forge-account-hint">At least 8 characters.</p>
          <p id="forge-signup-form-message" class="forge-form-message" role="status"></p>
          <button type="submit" class="btn">Create account</button>
          <p id="forge-signup-form-success" class="forge-form-success" hidden></p>
        </form>
        <form id="forge-login-form" data-form-type="account">
          <h3>Sign in</h3>
          <label for="forge-login-email">Email</label>
          <input id="forge-login-email" name="email" type="email" required autocomplete="email">
          <label for="forge-login-password">Password</label>
          <input id="forge-login-password" name="password" type="password" required minlength="8" autocomplete="current-password">
          <p id="forge-login-form-message" class="forge-form-message" role="status"></p>
          <button type="submit" class="btn">Sign in</button>
          <p id="forge-login-form-success" class="forge-form-success" hidden></p>
        </form>
      </div>
      <div class="forge-account-signed-in" data-forge-signed-in hidden>
        <p>Signed in as <span data-forge-customer-email></span></p>
        <h3>My bookings</h3>
        <div data-forge-my-bookings></div>
        <button type="button" class="btn forge-signout-btn" data-forge-signout>Sign out</button>
      </div>
    </section>
  `;
}

export const accountCss = `
  .forge-account { padding:calc(var(--space-unit) * 3) 0; background:var(--surface); color:var(--ink); }
  .forge-account > * { max-width:720px; margin-left:auto; margin-right:auto; padding-left:var(--space-unit); padding-right:var(--space-unit); }
  .forge-account h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.5); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); text-align:center; }
  .forge-account-intro { font-family:var(--font-body); text-align:center; color:var(--ink); margin:0 0 calc(var(--space-unit) * 2); line-height:1.5; }
  .forge-account-signed-out { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:calc(var(--space-unit) * 1.5); }
  .forge-account form { background:var(--bg); border:1px solid var(--muted); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); }
  .forge-account form h3 { font-family:var(--font-display); margin:0 0 var(--space-unit); font-size:1.25rem; }
  .forge-account label { display:block; font-family:var(--font-body); font-weight:600; font-size:0.9rem; margin:0 0 0.25rem; }
  .forge-account input { width:100%; box-sizing:border-box; font-family:var(--font-body); font-size:1rem; padding:0.6rem 0.75rem; margin:0 0 var(--space-unit); border:1px solid var(--muted); border-radius:var(--radius); background:var(--surface); color:var(--ink); }
  .forge-account input:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
  .forge-account-hint { font-family:var(--font-body); font-size:0.85rem; color:var(--muted); margin:calc(var(--space-unit) * -0.5) 0 var(--space-unit); }
  .forge-form-message { font-family:var(--font-body); font-size:0.9rem; min-height:1.2em; margin:0 0 var(--space-unit); }
  .forge-account-signed-in h3 { font-family:var(--font-display); margin:calc(var(--space-unit) * 1.5) 0 var(--space-unit); font-size:1.25rem; }
  .forge-account-signed-in [data-forge-my-bookings] ul { list-style:none; margin:0 0 calc(var(--space-unit) * 1.5); padding:0; }
  .forge-account-signed-in [data-forge-my-bookings] li { font-family:var(--font-body); border:1px solid var(--muted); border-radius:var(--radius); padding:var(--space-unit); margin:0 0 calc(var(--space-unit) * 0.75); line-height:1.5; }
  .forge-account .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:1rem; border:none; cursor:pointer; }
  .forge-account .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
`;
