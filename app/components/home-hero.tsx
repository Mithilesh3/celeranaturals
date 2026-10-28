"use client";

import { useEffect, useRef, useState, type TouchEvent } from "react";
import Link from "next/link";

/**
 * The three approved homepage banners, in the supplied order. All are
 * 1672x941, so the slider height stays steady between slides.
 *
 * The SHOP NOW artwork is baked into banners 1 and 2; `shopCta` is an
 * invisible anchor placed over that artwork so it is actually clickable. The
 * percentages were measured from the images themselves (see
 * scripts/probe-cta-position.mjs), not estimated by eye. Banner 3 carries no
 * SHOP NOW artwork, so it gets no hotspot rather than an invented one.
 */
const slides = [
  {
    src: "/assets/images/hero/Celera%20Isabgol%20Natural%20Health%20Banner(1).png",
    alt: "Naturally boost your digestive health with Celera Naturals Isabgol Powder",
    width: 1672,
    height: 941,
    shopCta: {
      href: "/product/celera-naturals-isabgol-psyllium-husk-2x100g",
      label: "Shop Celera Naturals Isabgol Psyllium Husk",
      position: "isabgol",
    },
  },
  {
    src: "/assets/images/hero/Natural%20Fiber%20Wellness%20Banner(1).png",
    alt: "Natural fiber for a happier, healthier you — Celera Naturals Isabgol Psyllium Husk",
    width: 1672,
    height: 941,
    shopCta: {
      href: "/product/celera-naturals-isabgol-psyllium-husk-2x100g",
      label: "Shop Celera Naturals Isabgol Psyllium Husk",
      position: "fiber",
    },
  },
  {
    src: "/assets/images/hero/Celera%20Healthcare%20Complete%20Nutrition%20Banner(1).png",
    alt: "Celera Healthcare complete nutrition range: CELEPRO, CelD3, C CAL-XT and C Cal-Forte",
    width: 1672,
    height: 941,
    shopCta: null,
  },
];

/**
 * Height ratio of the TALLEST banner, not the active one.
 *
 * All three approved banners are currently 1672x941, so this resolves to the
 * one shared ratio. It is still computed rather than hardcoded: if a banner is
 * ever replaced with a differently shaped file, sizing from the tallest slide
 * means no banner can overflow its box and the slider height stays constant
 * across the autoplay cycle, so there is no layout jump mid-rotation. A shorter
 * banner would simply centre with space above and below, which object-fit:
 * contain handles without cropping.
 */
const TALLEST_RATIO = Math.max(...slides.map((slide) => slide.height / slide.width));

/** Width-to-height of the slider box, shared by the CSS height budget below. */
const SLIDER_RATIO = 1 / TALLEST_RATIO;

/** Autoplay cadence requested for the new banners. */
const AUTO_ADVANCE_MS = 2000;
const normalizePosition = (current: number) => {
  if (current === 0) return slides.length;
  if (current === slides.length + 1) return 1;
  return Math.min(slides.length, Math.max(1, current));
};
const carouselSlides = [
  { ...slides[slides.length - 1], key: "clone-last" },
  ...slides.map((slide, index) => ({ ...slide, key: `slide-${index}` })),
  { ...slides[0], key: "clone-first" },
];

export function HomeHero() {
  const [position, setPosition] = useState(1);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [transitionEnabled, setTransitionEnabled] = useState(true);
  const [interactionTick, setInteractionTick] = useState(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const animationFrame = useRef<number | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const active = (position - 1 + slides.length) % slides.length;

  /*
   * Publishes the height of the page chrome above the hero (announcement strip
   * + navbar) as --hero-chrome, which the stylesheet subtracts from the
   * viewport to get the banner's height budget.
   *
   * Measured rather than hardcoded: the navbar is 93px on desktop and 67px on
   * mobile and has been re-sized more than once, and a stale constant here
   * would silently push the banner back under the fold. The CSS carries a
   * fallback so the first paint is already close and this only corrects it.
   */
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const publish = () => {
      // offsetTop against the document: everything above the hero is in normal
      // flow, so this is exactly the chrome height even though the header is
      // sticky.
      const chrome = section.getBoundingClientRect().top + window.scrollY;
      section.style.setProperty("--hero-chrome", `${Math.max(0, Math.round(chrome))}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(document.documentElement);
    const header = document.querySelector("header");
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReducedMotion(preference.matches);
    updatePreference();
    preference.addEventListener("change", updatePreference);
    return () => preference.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => () => {
    if (animationFrame.current !== null) window.cancelAnimationFrame(animationFrame.current);
  }, []);

  // Bumped by any manual navigation. The autoplay effect depends on it, so the
  // interval is torn down and restarted — otherwise, at a 2s cadence, a slide
  // the visitor just chose could be replaced a fraction of a second later.
  useEffect(() => {
    if (hovered) return;
    const timer = window.setInterval(() => {
      setPosition((current) => {
        const currentSlide = normalizePosition(current);
        if (reducedMotion) return currentSlide >= slides.length ? 1 : currentSlide + 1;
        return currentSlide + 1;
      });
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [hovered, reducedMotion, interactionTick]);

  const change = (direction: number) => {
    setInteractionTick((tick) => tick + 1);
    setPosition((current) => {
      const next = normalizePosition(current) + direction;
      if (!reducedMotion) return next;
      return next < 1 ? slides.length : next > slides.length ? 1 : next;
    });
  };

  const goToSlide = (index: number) => {
    setInteractionTick((tick) => tick + 1);
    if (index !== active) setPosition(index + 1);
  };

  const handleTransitionEnd = (event: React.TransitionEvent<HTMLDivElement>) => {
    if (reducedMotion || event.target !== event.currentTarget || event.propertyName !== "transform") return;
    const resetPosition = position === 0 ? slides.length : position === slides.length + 1 ? 1 : null;
    if (resetPosition === null) return;

    setTransitionEnabled(false);
    setPosition(resetPosition);
    animationFrame.current = window.requestAnimationFrame(() => {
      animationFrame.current = window.requestAnimationFrame(() => {
        setTransitionEnabled(true);
        animationFrame.current = null;
      });
    });
  };

  const finishTouch = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    const end = event.changedTouches[0];
    if (!start || !end) return;

    const deltaX = end.clientX - start.x;
    const deltaY = end.clientY - start.y;
    if (Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY)) {
      change(deltaX < 0 ? 1 : -1);
    }
  };

  return (
    <section className="home-hero" aria-label="Celera Naturals featured banners" ref={sectionRef}>
      {/*
        * The stage wraps the artwork and the two arrows.
        *
        * The arrows used to live inside .home-hero-slider, which meant they
        * could only ever be positioned over the banner. On a 360px phone the
        * banner is 203px wide-by-tall and each 36px arrow covered about a
        * tenth of it — on banner 2 that is the model's face and the
        * handwritten note. Hoisting them one level up lets the small-screen
        * rules drop them into the control strip underneath instead, without
        * duplicating the buttons or changing anything on desktop.
        *
        * The pointer handlers move here with them, so sliding the mouse from
        * the banner onto an arrow no longer counts as leaving the slider and
        * restarting autoplay under the cursor.
        */}
      <div
        className="home-hero-stage"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") setHovered(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setHovered(false);
        }}
      >
      <div
        className="home-hero-slider"
        data-hero-slider
        /*
         * The box is exactly the banner's own shape, so the artwork is never
         * stretched, letterboxed or cropped.
         *
         * aspect-ratio, not a vw calculation: `100vw` includes the classic
         * scrollbar, so on a desktop browser with one a vw-derived height is a
         * few pixels taller than the image and leaves a strip under the
         * banner. aspect-ratio measures this element's real width.
         *
         * --hero-ratio is the same number the other way up. The stylesheet
         * multiplies the available height by it to work out how wide the
         * banner may be and still fit below the navbar; keeping both values
         * here means the shape is declared once, by the artwork.
         */
        style={{
          aspectRatio: `1 / ${TALLEST_RATIO}`,
          ["--hero-ratio" as string]: `${SLIDER_RATIO}`,
        }}
        onTouchStart={(event) => {
          const touch = event.touches[0];
          if (touch) touchStart.current = { x: touch.clientX, y: touch.clientY };
        }}
        onTouchEnd={finishTouch}
        onTouchCancel={() => { touchStart.current = null; }}
      >
        <div
          className={`home-hero-track${transitionEnabled ? "" : " instant"}`}
          style={{ transform: `translate3d(-${position * 100}%, 0, 0)` }}
          onTransitionEnd={handleTransitionEnd}
        >
          {carouselSlides.map(({ key, ...slide }, index) => (
            <article
              className={`home-hero-slide${position === index ? " active" : ""}`}
              data-hero-slide
              key={key}
              aria-hidden={position !== index}
              >
              <img
                className="home-hero-art"
                src={slide.src}
                alt={slide.alt}
                width={slide.width}
                height={slide.height}
                loading="eager"
                fetchPriority={index === 1 ? "high" : "auto"}
                decoding="async"
              />
              {slide.shopCta && (
                <Link
                  className={`home-hero-shop-link home-hero-shop-link-${slide.shopCta.position}`}
                  href={slide.shopCta.href}
                  aria-label={slide.shopCta.label}
                  tabIndex={position === index ? 0 : -1}
                />
              )}
            </article>
          ))}
        </div>
        </div>
        <button className="home-hero-arrow home-hero-prev" type="button" aria-label="Show previous banner" onClick={() => change(-1)}>‹</button>
        <button className="home-hero-arrow home-hero-next" type="button" aria-label="Show next banner" onClick={() => change(1)}>›</button>
      </div>

      {/*
        * Dots live OUTSIDE the slider, in their own strip under the artwork.
        *
        * They used to be absolutely positioned over the banner, occupying
        * 85-97% of its height on a phone and 94-98% on desktop — which is
        * exactly where these banners paint their trust-badge strip ("100%
        * Natural", "No Added Preservatives", "Chemical Free"). The dots sat on
        * top of that text. Moving them below keeps the artwork completely
        * unobscured, and the slider box still measures exactly the image's
        * own aspect ratio, so nothing is cropped to make room.
        *
        * On desktop the arrows are centred over the banner's extreme left and
        * right edges, where all three banners carry only background, and they
        * clear both Shop Now hotspots. Below 560px they join the dots in this
        * strip instead — see .home-hero-arrow in main.css.
        */}
      <div className="home-hero-dots" role="group" aria-label="Choose a banner">
        {slides.map((slide, index) => (
          <button
            className={active === index ? "active" : ""}
            type="button"
            aria-label={`Show banner ${index + 1}: ${slide.alt}`}
            aria-current={active === index ? "true" : undefined}
            onClick={() => goToSlide(index)}
            key={slide.src}
          />
        ))}
      </div>
    </section>
  );
}
