/**
 * Homepage hero diagnosis.
 *
 * Measures the real rendered geometry of the header, the hero section, the
 * slider box, the active slide and its image at each target viewport, and
 * reports exactly how many pixels of artwork are clipped at the top and bottom
 * and how much of the hero section is NOT covered by the banner (the dark-blue
 * network strip).
 *
 *   node scripts/diagnose-hero.mjs [http://localhost:3171]
 */
import { evaluate, goto, launch, pageConnection, setViewport, sleep } from "./cdp.mjs";

const BASE = process.argv[2]?.startsWith("http") ? process.argv[2] : "http://localhost:3171";

const VIEWPORTS = [
  { name: "1920x1080", width: 1920, height: 1080, mobile: false },
  { name: "1440x900", width: 1440, height: 900, mobile: false },
  { name: "1366x768", width: 1366, height: 768, mobile: false },
  { name: "1024x768", width: 1024, height: 768, mobile: false },
  { name: "768x1024", width: 768, height: 1024, mobile: true },
  { name: "390x844", width: 390, height: 844, mobile: true },
  { name: "360x800", width: 360, height: 800, mobile: true },
];

const probe = `(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  const header = document.querySelector("header.site-header") || document.querySelector("header");
  const hero = document.querySelector(".home-hero");
  const slider = document.querySelector(".home-hero-slider");
  const track = document.querySelector(".home-hero-track");
  const dots = document.querySelector(".home-hero-dots");
  const slides = [...document.querySelectorAll(".home-hero-slide")];
  const activeIndex = slides.findIndex((s) => s.classList.contains("active"));
  const slide = slides[activeIndex] ?? slides[1];
  const img = slide?.querySelector("img");

  const headerCs = header ? getComputedStyle(header) : null;
  const sliderBox = box(slider);
  const imgBox = box(img);

  return {
    scrollY: Math.round(scrollY),
    header: { box: box(header), position: headerCs?.position, zIndex: headerCs?.zIndex },
    hero: box(hero),
    heroBg: hero ? getComputedStyle(hero).backgroundImage.slice(0, 60) : null,
    beforeBg: hero ? getComputedStyle(hero, "::before").backgroundImage : null,
    slider: sliderBox,
    sliderAspect: slider ? getComputedStyle(slider).aspectRatio : null,
    sliderOverflow: slider ? getComputedStyle(slider).overflow : null,
    track: box(track),
    slide: box(slide),
    slideAlign: slide ? getComputedStyle(slide).alignItems : null,
    activeIndex,
    img: imgBox,
    imgNatural: img ? img.naturalWidth + "x" + img.naturalHeight : null,
    imgFit: img ? getComputedStyle(img).objectFit : null,
    dots: box(dots),
    // How much of the image falls outside the slider box (what overflow clips).
    clipTop: sliderBox && imgBox ? +Math.max(0, sliderBox.top - imgBox.top).toFixed(1) : null,
    clipBottom: sliderBox && imgBox ? +Math.max(0, imgBox.bottom - sliderBox.bottom).toFixed(1) : null,
    // Hero section area not covered by the slider: this is where the dark-blue
    // network background shows through as a strip.
    stripTop: sliderBox ? +Math.max(0, sliderBox.top - box(hero).top).toFixed(1) : null,
    stripBottom: sliderBox ? +Math.max(0, box(hero).bottom - sliderBox.bottom).toFixed(1) : null,
    // Gap between the bottom of the header and the top of the banner.
    headerGap: header && sliderBox ? +(sliderBox.top - box(header).bottom).toFixed(1) : null,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
})()`;

const browser = await launch();
const page = await pageConnection(browser.port);

for (const vp of VIEWPORTS) {
  await setViewport(page, undefined, vp.width, vp.height, vp.mobile);
  await goto(page, undefined, BASE + "/");
  await sleep(1400);
  const r = await evaluate(page, undefined, probe);
  console.log(`\n=== ${vp.name} ===`);
  console.log(`  header   ${r.header.position} z=${r.header.zIndex} ${JSON.stringify(r.header.box)}`);
  console.log(`  hero     ${JSON.stringify(r.hero)}`);
  console.log(`  slider   aspect=${r.sliderAspect} overflow=${r.sliderOverflow} ${JSON.stringify(r.slider)}`);
  console.log(`  slide    align=${r.slideAlign} active=${r.activeIndex} ${JSON.stringify(r.slide)}`);
  console.log(`  img      fit=${r.imgFit} natural=${r.imgNatural} ${JSON.stringify(r.img)}`);
  console.log(`  dots     ${JSON.stringify(r.dots)}`);
  console.log(`  >> CLIP top=${r.clipTop}px bottom=${r.clipBottom}px`);
  console.log(`  >> BLUE STRIP above=${r.stripTop}px below=${r.stripBottom}px`);
  console.log(`  >> header->banner gap=${r.headerGap}px   doc h-overflow=${r.docOverflow}px`);
  console.log(`  >> hero ::before = ${r.beforeBg}`);
}

browser.child.kill();
page.close();
