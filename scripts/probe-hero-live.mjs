/**
 * Measures the hero on any origin — production or a local build — slide by
 * slide, at the widths in the brief. Reports, per slide, how much of the
 * artwork falls outside the slider's clipping box at top and bottom, whether
 * the sticky header overlaps the banner, and whether the height changes as
 * slides advance.
 *
 * Unlike test-hero-fullwidth.mjs this walks every slide explicitly rather
 * than sampling the most-visible image, because the reported symptom was
 * cropping that varied "depending on the slide".
 *
 *   node scripts/probe-hero-live.mjs https://celeranaturals.com
 */
import { evaluate, goto, launch, pageConnection, setViewport, sleep } from "./cdp.mjs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3601";
const WIDTHS = process.argv.slice(3).map(Number).filter(Boolean);
const SIZES = WIDTHS.length ? WIDTHS : [360, 390, 430, 768, 1024, 1366, 1920];

const SLIDE_PROBE = `(() => {
  const slider = document.querySelector('.home-hero-slider');
  if (!slider) return { missing: true };
  const sr = slider.getBoundingClientRect();
  const header = document.querySelector('.site-header');
  const hr = header ? header.getBoundingClientRect() : null;

  const slides = [...document.querySelectorAll('.home-hero-slide')].map((sl, i) => {
    const img = sl.querySelector('img');
    if (!img) return null;
    const ir = img.getBoundingClientRect();
    const name = decodeURIComponent((img.getAttribute('src') || '').split('/').pop() || '').slice(0, 30);
    return {
      i, name,
      natural: img.naturalWidth + 'x' + img.naturalHeight,
      ratio: +(img.naturalWidth / img.naturalHeight).toFixed(4),
      box: Math.round(ir.width) + 'x' + Math.round(ir.height),
      // Artwork falling outside the slider's overflow:hidden box.
      clipTop: Math.max(0, Math.round(sr.top - ir.top)),
      clipBottom: Math.max(0, Math.round(ir.bottom - sr.bottom)),
      objectFit: getComputedStyle(img).objectFit,
    };
  }).filter(Boolean);

  return {
    vw: innerWidth,
    sliderBox: Math.round(sr.width) + 'x' + Math.round(sr.height),
    sliderTop: Math.round(sr.top),
    headerBottom: hr ? Math.round(hr.bottom) : null,
    headerOverlapsHero: hr ? hr.bottom > sr.top + 1 : false,
    ratios: [...new Set(slides.map((s) => s.ratio))],
    slides,
  };
})()`;

const { child, port } = await launch();
const cdp = await pageConnection(port);

let worst = 0;
try {
  for (const w of SIZES) {
    await setViewport(cdp, undefined, w, 900, w < 768);
    await goto(cdp, undefined, `${BASE}/`, { waitMs: 3200 });
    const r = await evaluate(cdp, undefined, SLIDE_PROBE);
    if (r.missing) { console.log(`@${w}  no .home-hero-slider found`); continue; }

    // Height stability across slide changes.
    const heights = [];
    for (let i = 0; i < 10; i++) {
      heights.push(await evaluate(cdp, undefined,
        `Math.round(document.querySelector('.home-hero-slider').getBoundingClientRect().height)`));
      await sleep(400);
    }
    const distinct = [...new Set(heights)];

    console.log(`\n@${w}  slider=${r.sliderBox}  ratios=[${r.ratios.join(", ")}]  headerOverlap=${r.headerOverlapsHero}  heights=${distinct.join("/")}`);
    for (const s of r.slides) {
      const clip = s.clipTop + s.clipBottom;
      if (clip > worst) worst = clip;
      const flag = clip > 0 ? `  <<< CROPPED top=${s.clipTop} bottom=${s.clipBottom}` : "";
      console.log(`   slide ${s.i}  ${s.natural} (${s.ratio})  box=${s.box} fit=${s.objectFit}${flag}  ${s.name}`);
    }
  }
  console.log(`\nworst clipping seen anywhere: ${worst}px`);
} catch (error) {
  console.error("probe failed:", error && error.message ? error.message : error);
} finally {
  cdp.close();
  child.kill();
  await sleep(300);
  process.exit(0);
}
