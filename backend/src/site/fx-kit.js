/* ==========================================================================
   Forge AI — Effects Kit, integrated copy (fx-kit.js)
   Trimmed from ~/workspace/forge-ai-effects-kit/forge-effects.js for the
   ZIP builder. Only the gaps are here — what build.js already ships is
   NOT duplicated:
     - hero word splitter, whole-section reveal observer, FAQ accordion:
       already in app.js (buildJs).
   Included: Lenis smooth scroll, hero parallax, velocity skew (only
   when the site config enables it — expressive motion), header shadow,
   marquee duplication, testimonial autoplay carousel (with pointer
   drag, rubber-banding past the ends, and a velocity spring), the
   pinned interlude, and scene assembly (Brand Motion scroll story:
   feature sections build in 3D as they scroll through).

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
  /*    dots + prev/next, autoplay every 5s that pauses on hover/      */
  /*    focus and STOPS after the user takes control (repeat visitors  */
  /*    are not re-annoyed by a carousel that restarts itself).        */
  /*    Pauses when the tab is hidden.                                 */
  /*    Motion (hacks 9 + 10): no fixed-duration ease. Pointer drag   */
  /*    moves the track directly; past either end the drag moves at    */
  /*    35% (diminishing) and release springs back. On release the    */
  /*    track settles on a velocity spring — the Cudic touch spring   */
  /*    (stiffness 320, damping 32, mass 1), starting with the flick's */
  /*    velocity. Buttons/dots/autoplay spring the same way. Drag     */
  /*    never wraps: at an end it springs back to that end slide.     */
  /*    Reduced motion: no drag, no spring — jumps are instant.       */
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

      var pos = 0;      /* current track offset in px (negative = moved left) */
      var vel = 0;      /* px per second */
      var target = 0;   /* px offset the spring settles on */
      var rafId = 0;
      var lastTick = 0;
      var dragging = false;
      var slideW = function () { return root.clientWidth || 1; };
      var targetFor = function (i) { return -i * slideW(); };
      function setPos(x) { pos = x; track.style.transform = 'translateX(' + x.toFixed(2) + 'px)'; }
      function springStep(now) {
        var dt = Math.min((now - (lastTick || now)) / 1000, 0.05);
        lastTick = now;
        var accel = -320 * (pos - target) - 32 * vel;
        vel += accel * dt;
        pos += vel * dt;
        if (Math.abs(pos - target) < 0.5 && Math.abs(vel) < 5) {
          setPos(target); vel = 0; rafId = 0; lastTick = 0; return;
        }
        setPos(pos);
        rafId = requestAnimationFrame(springStep);
      }
      function springTo(x, v0) {
        target = x;
        vel = v0 || 0;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; lastTick = 0; }
        if (reducedMotion) { setPos(target); vel = 0; return; }
        rafId = requestAnimationFrame(springStep);
      }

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

      function goTo(i, v0) {
        index = (i + slides.length) % slides.length;
        springTo(targetFor(index), v0);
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

      /* Drag: pointer capture on the track, horizontal moves only
         (vertical scroll still works natively — see touch-action). */
      var dragStartX = 0, dragStartPos = 0, dragLastX = 0, dragLastT = 0, dragVel = 0;
      track.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        dragging = true;
        userTookOver = true;
        stop();
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; lastTick = 0; }
        dragStartX = e.clientX; dragStartPos = pos;
        dragLastX = e.clientX; dragLastT = performance.now(); dragVel = 0;
        root.classList.add('fx-dragging');
        try { track.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
      });
      track.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        var dx = e.clientX - dragStartX;
        var now = performance.now();
        var dt = Math.max(now - dragLastT, 1);
        dragVel = ((e.clientX - dragLastX) / dt) * 1000; /* px per second */
        dragLastX = e.clientX; dragLastT = now;
        var min = targetFor(slides.length - 1), max = 0;
        var x = dragStartPos + dx;
        /* Rubber-banding: past an end, the drag moves at 35%. */
        if (x > max) x = max + (x - max) * 0.35;
        if (x < min) x = min + (x - min) * 0.35;
        setPos(x);
      });
      var endDrag = function () {
        if (!dragging) return;
        dragging = false;
        root.classList.remove('fx-dragging');
        var w = slideW();
        var flick = Math.abs(dragVel) > 450; /* px per second */
        var moved = pos - dragStartPos;
        var nextIndex = index;
        if (flick || Math.abs(moved) > w * 0.2) {
          nextIndex = moved < 0 ? index + 1 : index - 1;
        }
        /* Clamp: no wrap on drag — an outward flick at an end springs back. */
        nextIndex = Math.max(0, Math.min(slides.length - 1, nextIndex));
        goTo(nextIndex, flick ? dragVel : 0);
      };
      track.addEventListener('pointerup', endDrag);
      track.addEventListener('pointercancel', endDrag);

      goTo(0);
      start();
    });
  });

  /* ------------------------------------------------------------------ */
  /* 7. Interlude reveal (interlude-reveal): the full-bleed photo      */
  /*    moment plays as a two-step scrubbed sequence, not a joint fade  */
  /*    and not a pin. The photo rises into view and settles; only on   */
  /*    continued scroll does the quote come up over it. Live           */
  /*    2026-12-02: the old fade showed photo and quote together, so    */
  /*    the moment read as a static banner. The sequence used to be     */
  /*    pinned (ScrollTrigger pin, page stops while it plays) — the pin */
  /*    is gone since 2026-12-05: measured on the northside regen, pin  */
  /*    engagement alone cost 0.88 CLS on every site with an interlude  */
  /*    (the pinned section jumps a viewport at the pin start, before   */
  /*    and after the Brand Motion batch — the pin predates it). The    */
  /*    page never stops now; the reveal plays across the section's     */
  /*    pass through the viewport instead. Reduced motion or no         */
  /*    ScrollTrigger: nothing is hidden — the photo and quote render   */
  /*    in place, fully readable.                                       */
  /* ------------------------------------------------------------------ */
  safe(function () {
    if (reducedMotion || !hasST) return;
    var sections = document.querySelectorAll('.interlude.fullbleed[data-reveal="interlude"]');
    if (!sections.length) return;
    sections.forEach(function (section) {
      var media = section.querySelector('.interlude-media');
      var img = media ? media.querySelector('img') : null;
      var overlay = section.querySelector('.interlude-overlay');
      if (!media || !overlay) return;
      /* Starting states are set here, in JS only — the CSS hides
         nothing, so a kit that never runs leaves a readable section.
         The photo starts 35% below, not 100%: at 100% the section
         was a full viewport of flat dark green until the scrub caught
         up (the audit's empty-slab interlude on mobile). At 35% the
         photo is already mostly there when the section enters, and
         still visibly rises as you scroll. */
      window.gsap.set(media, { yPercent: 35 });
      if (img) window.gsap.set(img, { scale: 1.15 });
      window.gsap.set(overlay, { autoAlpha: 0, y: 40 });
      var tl = window.gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: 'top bottom',
          end: 'center center',
          scrub: 0.6
        }
      });
      /* Step 1 — the photo rises into view and settles (first 55%). */
      tl.to(media, { yPercent: 0, ease: 'power2.out', duration: 0.55 }, 0);
      if (img) tl.to(img, { scale: 1, ease: 'power2.out', duration: 0.55 }, 0);
      /* Step 2 — only on continued scroll, the quote comes up (last 40%). */
      tl.to(overlay, { autoAlpha: 1, y: 0, ease: 'power2.out', duration: 0.4 }, 0.6);
    });
    /* Scrub positions depend on layout: refresh once everything (above
       all, the photos) has loaded, so the reveal does not land early. */
    window.addEventListener('load', function () {
      if (hasST) window.ScrollTrigger.refresh();
    });
  });

  /* ------------------------------------------------------------------ */
  /* 8. Scene assembly (scene-assemble): the Brand Motion scroll      */
  /*    story at section scale. A feature section's layers — photo,    */
  /*    heading, body — build in sequence as the section scrolls      */
  /*    through the viewport, on a scrubbed ScrollTrigger timeline:    */
  /*    the photo swings in from depth (rotateY + translateZ), the    */
  /*    heading and body rise after it, and scrolling back reverses    */
  /*    the build. No pin: the page never stops. Starting states are   */
  /*    set here, in JS only — the CSS hides nothing, so reduced       */
  /*    motion or a kit that never runs leaves the finished section.   */
  /*    On a phone the depth is halved: the assembly still reads at    */
  /*    390px without throwing the photo across the screen.           */
  /* ------------------------------------------------------------------ */
  safe(function () {
    if (reducedMotion || !hasST) return;
    var sections = document.querySelectorAll('.fx-scene-assemble');
    if (!sections.length) return;
    var isPhone = window.matchMedia('(max-width: 767px)').matches;
    var depth = isPhone ? -70 : -140;
    var rot = isPhone ? -6 : -12;
    var rise = isPhone ? 24 : 48;
    sections.forEach(function (section) {
      var img = section.querySelector('.feature-image');
      var heading = section.querySelector('.feature-text h2');
      var body = section.querySelector('.feature-text p');
      var tl = window.gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: 'top bottom',
          end: 'center center',
          scrub: 0.6
        }
      });
      if (img) {
        window.gsap.set(img, { rotationY: rot, z: depth, y: rise, autoAlpha: 0.55 });
        tl.to(img, { rotationY: 0, z: 0, y: 0, autoAlpha: 1, ease: 'power2.out', duration: 0.6 }, 0);
      }
      if (heading) {
        window.gsap.set(heading, { y: 24, autoAlpha: 0 });
        tl.to(heading, { y: 0, autoAlpha: 1, ease: 'power2.out', duration: 0.35 }, img ? 0.35 : 0);
      }
      if (body) {
        window.gsap.set(body, { y: 24, autoAlpha: 0 });
        tl.to(body, { y: 0, autoAlpha: 1, ease: 'power2.out', duration: 0.35 }, img ? 0.55 : 0.3);
      }
    });
  });

  /* Re-scan the page (e.g. after content is injected dynamically). */
  window.ForgeEffects = {
    refresh: function () {
      if (hasST) window.ScrollTrigger.refresh();
    }
  };
})();
