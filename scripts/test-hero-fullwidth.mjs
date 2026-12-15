/**
 * Checks the hero brief at the widths that were asked for.
 *
 * Three requirements pull against each other here; the brief picks which one
 * gives.
 *
 * The sharp banner must span the viewport edge to edge, the hero height must
 * stay where it is, and the banner's content must all stay on screen. At
 * 1.7768:1 those cannot all hold on a short, wide screen: a banner spanning a
 * 1920px viewport is 1080px tall and only 955px are available under the 125px
 * of strip and navbar.
 *
 * Three resolutions were tried and rejected, each losing something: capping
 * the width kept the proportions but left the banner centred and narrower
 * than the viewport; a blurred backdrop filled the gutters but still left the
 * sharp artwork narrow; object-fit: fill reached both edges but stretched the
 * headline and the product packs by up to 20%.
 *
 * The settled contract gives up the third requirement instead. Full width and
 * true proportions are absolute, so the height is simply whatever the ratio
 * dictates — viewportWidth / 1.7768 — and on a short, wide screen the last
 * stripe of the banner falls below the fold. That overflow is EXPECTED here
 * and is asserted to be exactly what the ratio requires and not a pixel more,
 * so a regression that pads the hero is still caught.
 *
 * Per width:
 *   - the slider box spans the viewport, at left: 0, with no overflow
 *   - the artwork spans it too: no gutters, no centred frame, and no blurred
 *     backdrop element anywhere in the slide
 *   - the artwork is drawn at its exact source proportions: no object-fit:
 *     fill, no stretch in either axis, at any width
 *   - the hero is exactly as tall as the artwork's own ratio makes it
 *   - no content is cropped: the whole source frame is drawn
 *   - the announcement bar and navbar are fully visible ABOVE the hero,
 *     with no overlap
 *   - the hero backdrop does not show below the artwork as a strip
 *   - the hero is not a card: no rounded corners, no drop shadow
 *   - the height does not change as the slides advance
 *
 *   node scripts/test-hero-fullwidth.mjs http://127.0.0.1:3401
 */
import { evaluate, goto, launch, pageConnection, screenshot, setViewport, sleep } from "./cdp.mjs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3401";
const WIDTHS = [
  [1920, 1080],
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [320, 568],
];

const PROBE = `(() => {
  const hero = document.querySelector('.home-hero');
  const slider = document.querySelector('.home-hero-slider');
  const header = document.querySelector('.site-header');
  const strip = document.querySelector('.top-strip');

  // The image covering the most of the viewport, so a mid-transition sample
  // still measures a real slide instead of matching nothing.
  const img = [...document.querySelectorAll('.home-hero-slide img')]
    .map((i) => {
      const r = i.getBoundingClientRect();
      return { i, r, seen: Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) };
    })
    .filter((o) => o.r.width > 0)
    .sort((a, b) => b.seen - a.seen)[0];

  const sr = slider.getBoundingClientRect();
  const hr = hero.getBoundingClientRect();
  const headerR = header.getBoundingClientRect();
  const sc = getComputedStyle(slider);

  const out = {
    vw: innerWidth,
    vh: innerHeight,
    sliderW: Math.round(sr.width),
    sliderH: Math.round(sr.height),
    sliderLeft: Math.round(sr.left),
    heroW: Math.round(hr.width),
    heroTop: Math.round(hr.top),
    headerBottom: Math.round(headerR.bottom),
    stripTop: Math.round(strip ? strip.getBoundingClientRect().top : 0),
    radius: sc.borderTopLeftRadius,
    shadow: sc.boxShadow,
    maxW: sc.maxWidth,
    sliderH: Math.round(sr.height),
    sliderBottom: Math.round(sr.bottom),
    // Hero area below the artwork. This is where the old navy + network-svg
    // backdrop showed through as a dark band under every banner.
    stripBelow: Math.round(Math.max(0, hr.bottom - sr.bottom)),
    heroBgColor: getComputedStyle(hero).backgroundColor,
    heroBgImage: getComputedStyle(hero).backgroundImage,
    heroBeforeImage: getComputedStyle(hero, "::before").backgroundImage,
    // Both are from superseded designs and must be gone.
    backdrops: document.querySelectorAll(".home-hero-backdrop").length,
    frames: document.querySelectorAll(".home-hero-frame").length,
    docOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
  };
  if (img) {
    const b = img.r, n = img.i;
    // Fit-aware: under object-fit: fill the drawn rect IS the box, so the
    // contain-style min() scale would report a phantom letterbox.
    const fit = getComputedStyle(n).objectFit;
    const scale = fit === "fill" ? null : Math.min(b.width / n.naturalWidth, b.height / n.naturalHeight);
    out.fit = fit;
    out.paintedW = scale === null ? Math.round(b.width) : Math.round(n.naturalWidth * scale);
    out.paintedH = scale === null ? Math.round(b.height) : Math.round(n.naturalHeight * scale);
    // >1 means the frame is drawn wider than its own shape; <1 means taller.
    out.stretchX = +((b.width / b.height) / (n.naturalWidth / n.naturalHeight)).toFixed(3);
    out.boxW = Math.round(b.width);
    out.boxH = Math.round(b.height);
    // Non-zero means object-fit is letterboxing inside a differently shaped box.
    out.letterbox = (out.boxH - out.paintedH) + (out.boxW - out.paintedW);
    out.ratio = +(n.naturalWidth / n.naturalHeight).toFixed(4);
    // Pixels of artwork falling outside the slider's clipping box.
    out.clipped = Math.max(0, Math.round(sr.top - b.top)) + Math.max(0, Math.round(b.bottom - sr.bottom));
  }
  return out;
})()`;

/* Sampled from Node in a loop: the CDP helper does not await promises, so an
   in-page setInterval would resolve to an unusable object. */
const HEIGHT_NOW = `Math.round(document.querySelector('.home-hero-slider').getBoundingClientRect().height)`;

const { child, port } = await launch();
const cdp = await pageConnection(port);

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  ok ? pass++ : fail++;
};

try {
  for (const [w, h] of WIDTHS) {
    await setViewport(cdp, undefined, w, h, w < 900);
    await goto(cdp, undefined, `${BASE}/`, { waitMs: 2400 });
    const r = await evaluate(cdp, undefined, PROBE);

    console.log(`\n@${w}x${h}  slider=${r.sliderW}x${r.sliderH} left=${r.sliderLeft}  maxW=${r.maxW}`);

    check(`@${w} slider box spans the full viewport width`,
      r.sliderW >= r.vw - 1 && r.sliderLeft === 0, `${r.sliderW}/${r.vw} at left=${r.sliderLeft}`);
    // The hero is exactly as tall as the ratio makes it — no padding, no
    // clamp. Whatever falls below the fold is therefore the unavoidable
    // minimum, and is reported rather than treated as a defect.
    const naturalH = Math.round(r.vw / 1.7768);
    const belowFold = Math.max(0, r.sliderBottom - r.vh);
    check(`@${w} hero height is exactly the artwork's own ratio`,
      Math.abs(r.sliderH - naturalH) <= 2,
      `${r.sliderH}px vs ${naturalH}px from the ratio` + (belowFold ? `; ${belowFold}px below the fold, as the ratio requires` : "; fully above the fold"));
    check(`@${w} no backdrop strip shows below the artwork`,
      r.heroBgImage === "none" && r.heroBeforeImage === "none",
      `bg ${r.heroBgColor} / ${r.heroBgImage.slice(0, 40)}, ::before ${r.heroBeforeImage.slice(0, 40)}`);
    check(`@${w} hero section has no side margins`,
      r.heroW >= r.vw - 1, `${r.heroW}/${r.vw}`);
    check(`@${w} the sharp artwork spans the full viewport width`,
      r.paintedW >= r.vw - 1 && r.boxW >= r.vw - 1,
      `drawn ${r.paintedW}x${r.paintedH} in a ${r.boxW}x${r.boxH} box, viewport ${r.vw}`);
    check(`@${w} no centred frame or blurred backdrop remains`,
      r.backdrops === 0 && r.frames === 0,
      `${r.backdrops} backdrop(s), ${r.frames} frame(s)`);
    // The regression this guards: object-fit: fill squashed the headline and
    // the product packs. stretchX is drawn-box-shape over source-file-shape,
    // so 1.000 means a logo is still round.
    check(`@${w} artwork is drawn at its exact source proportions`,
      r.fit !== "fill" && Math.abs(r.stretchX - 1) < 0.005,
      `fit ${r.fit}, shape ratio ${r.stretchX} (1.000 = undistorted)`);
    check(`@${w} no banner content is cropped`,
      r.clipped === 0 && r.letterbox === 0 && r.ratio === 1.7768,
      `clipped ${r.clipped}px, letterbox ${r.letterbox}px, source ratio ${r.ratio}`);
    check(`@${w} navbar sits fully above the hero with no overlap`,
      r.stripTop >= 0 && r.headerBottom <= r.heroTop,
      `strip top ${r.stripTop}, header bottom ${r.headerBottom}, hero top ${r.heroTop}`);
    check(`@${w} hero is not styled as a card`,
      r.radius === "0px" && r.shadow === "none", `radius ${r.radius}, shadow ${r.shadow.slice(0, 28)}`);
    check(`@${w} no horizontal page overflow`, r.docOverflow === 0, `${r.docOverflow}px`);

    if (w === 1920 || w === 390) {
      await screenshot(cdp, undefined, `.audit/fullwidth-${w}.png`);
    }
  }

  // ---- height stability across slide changes ------------------------------
  await setViewport(cdp, undefined, 1440, 900, false);
  await goto(cdp, undefined, `${BASE}/`, { waitMs: 2400 });
  // Sample across more than two full 2s autoplay cycles of three slides.
  const heights = [];
  for (let i = 0; i < 32; i++) {
    heights.push(await evaluate(cdp, undefined, HEIGHT_NOW));
    await sleep(250);
  }
  const unique = [...new Set(heights)];
  check("slider height never changes as the slides advance",
    unique.length === 1, `${unique.length} distinct height(s): ${unique.join(", ")}`);
} catch (error) {
  check("harness completed", false, error.message);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  cdp.close();
  child.kill();
  await sleep(300);
  process.exit(fail ? 1 : 0);
}
