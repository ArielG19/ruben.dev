/**
 * Motion layer (GSAP + SplitText + ScrollTrigger, self-hosted in js/vendor).
 *
 * initMotion() returns true when it takes over the reveal animations. It returns
 * false with reduced motion or if GSAP did not load; app.js then uses its CSS reveal.
 * The hidden state always comes from CSS (.animate-on-scroll / .motion-wait), and every
 * animation cleans up after itself, so hover effects and layout stay in the stylesheet.
 */
function initMotion() {
  const root = document.documentElement;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (reduceMotion || !window.gsap || !window.SplitText || !('IntersectionObserver' in window)) {
    root.classList.remove('motion-wait');
    return false;
  }

  gsap.registerPlugin(SplitText);
  gsap.defaults({ ease: 'power2.out', duration: 1.4 });

  // CSS transitions on the same properties would fight GSAP, so they pause meanwhile
  const begin = (el) => {
    el.classList.add('is-animating');
    el.classList.remove('animate-on-scroll');
  };
  const finish = (el) => {
    gsap.set(el, { clearProps: 'opacity,transform,clipPath' });
    el.classList.remove('is-animating');
  };

  /* --- Building blocks ---------------------------------------------------- */
  const fadeUp = (el) => {
    begin(el);
    return gsap.fromTo(el, { opacity: 0, y: 36 }, { opacity: 1, y: 0, onComplete: finish, onCompleteParams: [el] });
  };

  // Lines rise from behind a mask. The original markup is restored at the end.
  const riseLines = (el) => {
    begin(el);
    const split = SplitText.create(el, { type: 'lines', mask: 'lines', linesClass: 'motion-line', aria: 'none' });
    return gsap.from(split.lines, {
      yPercent: 115,
      duration: 1.7,
      stagger: 0.24,
      ease: 'power3.out',
      onComplete: () => {
        split.revert();
        finish(el);
      }
    });
  };

  // Photo uncovered from bottom to top while it settles into its final scale
  const uncover = (el) => {
    const img = el.querySelector('img');
    begin(el);
    return gsap.timeline({ onComplete: () => { finish(el); gsap.set(img, { clearProps: '--photo-zoom' }); } })
      .fromTo(el, { clipPath: 'inset(100% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.6, ease: 'power3.inOut' })
      .fromTo(img, { '--photo-zoom': 1.18 }, { '--photo-zoom': 1, duration: 2 }, 0.1);
  };

  const countUp = (el) => {
    const finalText = el.textContent;
    const state = { value: 0 };
    el.style.minWidth = `${el.offsetWidth}px`; // keeps the label still while digits change
    el.textContent = '0';
    return gsap.to(state, {
      value: parseInt(finalText, 10),
      duration: 2.2,
      ease: 'power2.out',
      onUpdate: () => { el.textContent = Math.round(state.value); },
      onComplete: () => {
        el.textContent = finalText;
        el.style.minWidth = '';
      }
    });
  };

  /* --- Hero intro --------------------------------------------------------- */
  const playHero = () => {
    const pick = (selector) => gsap.utils.toArray(selector, document.querySelector('.hero'));
    const intro = gsap.timeline({ delay: 0.2 });

    intro.add(pick('.hero-kicker').map(fadeUp), 0);
    intro.add(pick('.hero-title').map(riseLines), 0.25);
    intro.add(pick('.hero-lead').map(fadeUp), 1.1);
    intro.add(pick('.hero-actions .pill-btn').map(fadeUp), 1.5, 'start', 0.18);
    pick('.stat-card').forEach((card, i) => intro.add(fadeUp(card), 1.9 + i * 0.2));
    pick('.stat-num').forEach((num, i) => intro.add(countUp(num), 2 + i * 0.2));
    intro.add(pick('.hero-proof').map(fadeUp), 2.3);

    root.classList.remove('motion-wait');
  };

  // Lines are measured, so wait for the web font (but never longer than 0.8 s)
  const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
  Promise.race([fontsReady, new Promise((resolve) => setTimeout(resolve, 800))]).then(playHero);

  /* --- Reveals on scroll -------------------------------------------------- */
  const reveal = (el) => {
    if (el.matches('.display-title')) return riseLines(el);
    if (el.matches('.about-photo, .info-card--photo')) return uncover(el);
    return fadeUp(el);
  };

  // Elements that come into view together (a row of cards) enter one after another
  const observer = new IntersectionObserver((entries) => {
    entries.filter((entry) => entry.isIntersecting).forEach((entry, i) => {
      observer.unobserve(entry.target);
      gsap.delayedCall(i * 0.18, () => {
        if (entry.target.classList.contains('animate-on-scroll')) reveal(entry.target);
      });
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -10% 0px' });

  const ctaPanel = document.querySelector('.cta-panel');
  document.querySelectorAll('.animate-on-scroll').forEach((el) => {
    if (el !== ctaPanel) observer.observe(el);
  });

  // The CTA waits until its title is in view, then plays as one sequence
  if (ctaPanel) {
    const ctaObserver = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      ctaObserver.disconnect();
      const content = ctaPanel.querySelector('.cta-panel__content');
      const sequence = gsap.timeline();
      sequence.add(fadeUp(ctaPanel), 0);
      sequence.add(fadeUp(content.querySelector('.tag-pill')), 0.4);
      sequence.add(riseLines(content.querySelector('.cta-title')), 0.55);
      sequence.add(fadeUp(content.querySelector('.cta-text')), 1.3);
      sequence.add(fadeUp(content.querySelector('.cta-actions')), 1.65);
    }, { threshold: 0.3 });
    ctaObserver.observe(ctaPanel);
  }

  // Filtering takes control of the cards: settle any pending entrance first
  const filters = document.getElementById('project-filters');
  if (filters) {
    filters.addEventListener('click', () => {
      document.querySelectorAll('.project-cyber-card').forEach((card) => {
        observer.unobserve(card);
        gsap.killTweensOf(card);
        card.classList.remove('animate-on-scroll');
        finish(card);
      });
      // The page height changes, so the scroll effects below need new positions
      if (window.ScrollTrigger) gsap.delayedCall(0.1, () => ScrollTrigger.refresh());
    }, true);
  }

  initPointerMotion();
  initScrollMotion();
  return true;
}

/* --- Pointer: the ring follows the mouse, the rest answers at other depths ---- */
function initPointerMotion() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  // depth = pixels travelled from the centre to the edge of the section
  const follow = (section, layers) => {
    if (!section) return;
    const movers = layers.flatMap(([selector, depth]) =>
      gsap.utils.toArray(selector, section).map((el) => ({
        depth,
        x: gsap.quickTo(el, 'x', { duration: 1.1, ease: 'power3.out' }),
        y: gsap.quickTo(el, 'y', { duration: 1.1, ease: 'power3.out' })
      })));
    const moveTo = (x, y) => movers.forEach((m) => { m.x(x * m.depth); m.y(y * m.depth); });

    section.addEventListener('pointermove', (event) => {
      const box = section.getBoundingClientRect();
      moveTo(((event.clientX - box.left) / box.width) * 2 - 1, ((event.clientY - box.top) / box.height) * 2 - 1);
    });
    section.addEventListener('pointerleave', () => moveTo(0, 0));
  };

  follow(document.querySelector('.hero'), [['.hero-art', 55], ['.flare', -30], ['.hero-watermark', -22]]);
  follow(document.querySelector('.cta-panel'), [['.cta-panel__art', 40], ['.flare', -24]]);
}

/* --- Scroll: decorative layers and photos move at their own pace -------------- */
function initScrollMotion() {
  if (!window.ScrollTrigger) return;
  gsap.registerPlugin(ScrollTrigger);
  document.documentElement.classList.add('motion-scroll');

  // Percent properties, so they add up with the x / y of the pointer motion
  const onScroll = (target, trigger, from, to, start = 'top bottom') => {
    if (!target || !trigger) return;
    gsap.fromTo(target, from, {
      ...to,
      ease: 'none',
      scrollTrigger: { trigger, start, end: 'bottom top', scrub: 0.8 }
    });
  };

  const hero = document.querySelector('.hero');
  onScroll(document.querySelector('.hero-art'), hero, { yPercent: 0 }, { yPercent: 28 }, 'top top');
  onScroll(document.querySelector('.hero-watermark'), hero, { xPercent: 0 }, { xPercent: 22 }, 'top top');

  document.querySelectorAll('.about-photo, .info-card--photo').forEach((frame) => {
    onScroll(frame.querySelector('img'), frame, { '--photo-shift': '-5%' }, { '--photo-shift': '5%' });
  });

  const cta = document.querySelector('.cta-panel');
  onScroll(document.querySelector('.cta-panel__art'), cta, { rotation: -16, yPercent: -8 }, { rotation: 16, yPercent: 8 });
}
