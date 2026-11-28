/* ==========================================================================
   Forge AI — Effects Kit, integrated copy (fx-kit.js)
   Trimmed from ~/workspace/forge-ai-effects-kit/forge-effects.js for the
   ZIP builder. Only the gaps are here — what build.js already ships is
   NOT duplicated:
     - hero word splitter, whole-section reveal observer, FAQ accordion:
       already in app.js (buildJs).
   Included: Lenis smooth scroll, hero parallax, velocity skew (only
   when the site config enables it — expressive motion), header shadow,
   marquee duplication, testimonial autoplay carousel.

   Loads after the vendored libs (js/vendor/gsap.min.js,
   js/vendor/ScrollTrigger.min.js, js/vendor/lenis.min.js). Every
   feature degrades gracefully: if a lib is absent, the page stays
   fully readable.

   Config (set by buildPage before this script loads):
     window.FORGE_EFFECTS = { skew: true/false, smooth: true/false }
   ========================================================================== */
(function () {
  'use strict';

  var cfg = window.FORGE_EFFECTS || {};
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hasGsap = typeof window.gsap !== 'undefined';
  var hasST = hasGsap && typeof window.ScrollTrigger !== 'undefined';
  var hasLenis = typeof window.Lenis !== 'undefined';

  document.documentElement.classList.add('fx-js');
  if (hasGsap && hasST) {
    document.documentElement.classList.add('fx-gsap');
    window.gsap.registerPlugin(window.ScrollTrigger);
  }

  /* Run each module in its own try/catch so one failure cannot kill
     the rest of the kit. Content is never hidden by a failed module. */
  function safe(fn) {
    try { fn(); } catch (err) { if (window.console) console.warn('[forge-effects]', err); }
  }

  /* ------------------------------------------------------------------ */
  /* 1. Lenis smooth scrolling, wired to GSAP's ticker when available  */
  /*    (the documented Lenis + ScrollTrigger pattern). Anchor clicks  */
  /*    smooth-scroll with a 72px offset for the sticky header.        */
  /* ------------------------------------------------------------------ */
  var lenis = null;
  safe(function () {
    if (reducedMotion || cfg.smooth === false || !hasLenis) return;
    lenis = new window.Lenis({ lerp: typeof cfg.lerp === 'number' ? cfg.lerp : 0.1, smoothWheel: true });
    window.__lenis = lenis;
    if (hasGsap) {
      lenis.on('scroll', window.ScrollTrigger.update);
      var tick = function (time) { lenis.raf(time * 1000); };
      window.gsap.ticker.add(tick);
      window.gsap.ticker.lagSmoothing(0);
    } else {
      var raf = function (time) { lenis.raf(time); requestAnimationFrame(raf); };
      requestAnimationFrame(raf);
    }
  });

  safe(function () {
    document.addEventListener('click', function (event) {
      var anchor = event.target.closest ? event.target.closest('a[href^="#"]') : null;
      if (!anchor) return;
      var hash = anchor.getAttribute('href');
      if (!hash || hash === '#') return;
      var target = document.querySelector(hash);
      if (!target) return;
      event.preventDefault();
      if (lenis) lenis.scrollTo(target, { offset: -72 });
      else target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
    });
  });

  /* ------------------------------------------------------------------ */
  /* 2. Hero parallax: the hero visual drifts up slightly as you       */
  /*    scroll away (scrubbed, -6%). Subtle on purpose. No-ops unless  */
  /*    a hero variant emits .fx-hero-card / .fx-hero.                 */
  /* ------------------------------------------------------------------ */
  safe(function () {
    if (reducedMotion || !hasST) return;
    var card = document.querySelector('.fx-hero-card');
    var hero = document.querySelector('.fx-hero');
    if (!card || !hero) return;
    window.gsap.to(card, {
      yPercent: -6, ease: 'none',
      scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true }
    });
  });

  /* ------------------------------------------------------------------ */
  /* 3. Velocity skew (.fx-skew): the grid leans into fast scrolls    */
  /*    and eases back to level. Clamped to ±8°, lerped at 0.2/tick,   */
  /*    driven by Lenis scroll velocity. Only when the site config     */
  /*    enables it (expressive motion). Skipped entirely without      */
  /*    GSAP + Lenis, and skipped for reduced motion.                 */
  /* ------------------------------------------------------------------ */
  safe(function () {
    if (reducedMotion || cfg.skew === false || !hasGsap || !lenis) return;
    if (!document.querySelector('.fx-skew')) return;
    var skewSetter = window.gsap.quickSetter('.fx-skew', 'skewY', 'deg');
    var clampSkew = window.gsap.utils.clamp(-8, 8);
    var skewTarget = 0, skewCurrent = 0;
    lenis.on('scroll', function (e) { skewTarget = clampSkew(e.velocity * 0.25); });
    window.gsap.ticker.add(function () {
      skewCurrent += (skewTarget - skewCurrent) * 0.2;
      if (Math.abs(skewCurrent) < 0.01) skewCurrent = 0;
      skewSetter(skewCurrent);
    });
  });

  /* ------------------------------------------------------------------ */
  /* 4. Header shadow: .fx-scrolled toggles once the page moves.       */
  /* ------------------------------------------------------------------ */
  safe(function () {
    var header = document.querySelector('.fx-header');
    if (!header) return;
    var onScroll = function () {
      header.classList.toggle('fx-scrolled', window.scrollY > 8);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  });

  /* ------------------------------------------------------------------ */
  /* 5. Marquee: group the track's items into two identical groups    */
  /*    so the CSS -50% loop is seamless (each group is exactly half   */
  /*    the track). The second group is aria-hidden.                   */
  /* ------------------------------------------------------------------ */
  safe(function () {
    document.querySelectorAll('.fx-marquee-track').forEach(function (track) {
      if (track.dataset.fxGrouped) return;
      track.dataset.fxGrouped = '1';
      var items = Array.from(track.childNodes);
      var group1 = document.createElement('div');
      group1.className = 'fx-marquee-group';
      items.forEach(function (node) { group1.appendChild(node); });
      var group2 = group1.cloneNode(true);
      group2.setAttribute('aria-hidden', 'true');
      group2.querySelectorAll('[id]').forEach(function (el) { el.removeAttribute('id'); });
      track.appendChild(group1);
      track.appendChild(group2);
    });
  });

  /* ------------------------------------------------------------------ */
  /* 6. Testimonial carousel (.fx-carousel). Hand-rolled, no library:  */
  /*    transform-based slides, dots + prev/next, autoplay every 5s    */
  /*    that pauses on hover/focus and STOPS after the user takes       */
  /*    control (repeat visitors are not re-annoyed by a carousel      */
  /*    that restarts itself). Pauses when the tab is hidden.          */
  /* ------------------------------------------------------------------ */
  safe(function () {
    var delay = typeof cfg.autoplayDelay === 'number' ? cfg.autoplayDelay : 5000;
    document.querySelectorAll('.fx-carousel').forEach(function (root) {
      if (root.dataset.fxInit) return;
      root.dataset.fxInit = '1';
      var track = root.querySelector('.fx-carousel-track');
      var slides = root.querySelectorAll('.fx-carousel-slide');
      if (!track || slides.length < 2) return;
      var prev = root.querySelector('.fx-carousel-prev');
      var next = root.querySelector('.fx-carousel-next');
      var dotsWrap = root.querySelector('.fx-carousel-dots');
      var index = 0, timer = null, userTookOver = false;

      var dots = [];
      if (dotsWrap) {
        slides.forEach(function (_, i) {
          var dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'fx-carousel-dot';
          dot.setAttribute('aria-label', 'Go to testimonial ' + (i + 1));
          dot.addEventListener('click', function () { userTookOver = true; stop(); goTo(i); });
          dotsWrap.appendChild(dot);
          dots.push(dot);
        });
      }

      function goTo(i) {
        index = (i + slides.length) % slides.length;
        /* One slide is 100/N % of the track's width (each slide is
           flex 0 0 100% of the viewport), so translate by that. */
        track.style.transform = 'translateX(-' + (index * (100 / slides.length)) + '%)';
        dots.forEach(function (dot, j) {
          if (j === index) dot.setAttribute('aria-current', 'true');
          else dot.removeAttribute('aria-current');
        });
      }
      function stop() { if (timer) { clearInterval(timer); timer = null; } }
      function start() {
        if (reducedMotion || userTookOver || document.hidden) return;
        stop();
        timer = setInterval(function () { goTo(index + 1); }, delay);
      }
      if (prev) prev.addEventListener('click', function () { userTookOver = true; stop(); goTo(index - 1); });
      if (next) next.addEventListener('click', function () { userTookOver = true; stop(); goTo(index + 1); });
      root.addEventListener('mouseenter', stop);
      root.addEventListener('mouseleave', start);
      root.addEventListener('focusin', stop);
      root.addEventListener('focusout', start);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) stop(); else start();
      });
      goTo(0);
      start();
    });
  });

  /* Re-scan the page (e.g. after content is injected dynamically). */
  window.ForgeEffects = {
    refresh: function () {
      if (hasST) window.ScrollTrigger.refresh();
    }
  };
})();
