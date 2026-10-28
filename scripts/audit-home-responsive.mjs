/**
 * Full-homepage responsive audit at the ten widths in the brief.
 *
 * Measures the real rendered page rather than asserting from CSS: horizontal
 * overflow and which element causes it, the hero geometry for each of the
 * three slides, navbar overlap, whether the carousel arrows sit over the Shop
 * Now artwork, undersized touch targets, the WhatsApp button's margins and
 * what it covers, and the grid shape of every homepage section.
 *
 *   node scripts/audit-home-responsive.mjs [http://localhost:3171] [--shots]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { evaluate, goto, launch, pageConnection, screenshot, setViewport, sleep } from "./cdp.mjs";

const BASE = process.argv[2]?.startsWith("http") ? process.argv[2] : "http://localhost:3171";
const SHOTS = process.argv.includes("--shots");
const OUT = path.join(process.cwd(), ".audit", "home");
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { w: 320, h: 568, mobile: true },
  { w: 360, h: 800, mobile: true },
  { w: 375, h: 667, mobile: true },
  { w: 390, h: 844, mobile: true },
  { w: 430, h: 932, mobile: true },
  { w: 768, h: 1024, mobile: true },
  { w: 1024, h: 768, mobile: false },
  { w: 1366, h: 768, mobile: false },
  { w: 1440, h: 900, mobile: false },
  { w: 1920, h: 1080, mobile: false },
];

const PROBE = `(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
  const doc = document.documentElement;
  const vw = doc.clientWidth;

  const overflow = [...document.querySelectorAll("body *")]
    .map((el) => ({ el, b: el.getBoundingClientRect() }))
    .filter(({ el, b }) => {
      if (b.width === 0 || b.height === 0) return false;
      const cs = getComputedStyle(el);
      if (cs.position === "fixed" || cs.visibility === "hidden" || cs.display === "none") return false;
      if (el.closest(".home-hero-slider")) return false;
      return b.right > vw + 1 || b.left < -1;
    })
    .map(({ el, b }) => el.tagName.toLowerCase() + "." + String(el.className || "").split(" ").filter(Boolean).slice(0, 2).join(".") + " [" + Math.round(b.left) + "," + Math.round(b.right) + "]")
    .slice(0, 6);

  const header = document.querySelector("header.site-header") || document.querySelector("header");
  const hero = document.querySelector(".home-hero");
  const slider = document.querySelector(".home-hero-slider");
  const art = [...document.querySelectorAll(".home-hero-art")]
    .map((i) => ({ i, b: i.getBoundingClientRect() }))
    .filter((o) => o.b.width > 0)
    .sort((a, b) => (Math.min(b.b.right, vw) - Math.max(b.b.left, 0)) - (Math.min(a.b.right, vw) - Math.max(a.b.left, 0)))[0];

  const prev = document.querySelector(".home-hero-prev");
  const next = document.querySelector(".home-hero-next");
  const dots = document.querySelector(".home-hero-dots");
  const hotspot = [...document.querySelectorAll(".home-hero-shop-link")]
    .map((h) => ({ h, b: h.getBoundingClientRect() }))
    .filter((o) => o.b.left >= -1 && o.b.right <= vw + 1 && o.b.width > 0)
    .map((o) => o.h)[0];

  const overlaps = (a, b) => !!a && !!b && a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

  // .whatsapp-dock is display: contents and has no box; the float is the button.
  const waLink = document.querySelector(".whatsapp-float");
  const waBox = r(waLink);
  const waBubble = r(document.querySelector(".whatsapp-bubble"));

  /*
   * Effective tap area, not the element box. Several controls here are small
   * boxes with a ::after that grows only the hit area (the Shop Now hotspots
   * do exactly that), so measuring getBoundingClientRect alone reports false
   * positives. hitSpan probes upward and downward from the centre with
   * elementFromPoint and returns how many pixels tall the target really is.
   */
  const hitSpan = (el, b) => {
    const cx = Math.round(b.left + b.width / 2);
    const cy = Math.round(b.top + b.height / 2);
    const hits = (y) => { const hit = document.elementFromPoint(cx, y); return !!hit && (hit === el || el.contains(hit) || hit.contains(el)); };
    if (!hits(cy)) return Math.round(b.height);
    let up = 0, down = 0;
    while (up < 30 && cy - up - 1 >= 0 && hits(cy - up - 1)) up++;
    while (down < 30 && cy + down + 1 < innerHeight && hits(cy + down + 1)) down++;
    return up + down + 1;
  };

  const smallTaps = [...document.querySelectorAll("a, button")]
    .map((el) => ({ el, b: el.getBoundingClientRect() }))
    .filter(({ el, b }) => {
      if (b.width === 0 || b.height === 0) return false;
      // Off-screen carousel clones are not tap targets; elementFromPoint
      // cannot probe them, which made them look like 17px hotspots.
      if (b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") return false;
      if (b.height >= 40 && b.width >= 24) return false;
      return hitSpan(el, b) < 40 || b.width < 24;
    })
    .map(({ el, b }) => (el.getAttribute("aria-label") || el.textContent || el.className || "?").trim().slice(0, 30) + " box " + Math.round(b.width) + "x" + Math.round(b.height) + " hit " + hitSpan(el, b))
    .slice(0, 8);

  const grids = [...document.querySelectorAll(".home-category-grid, .commerce-product-grid, .home-trust-panel, .home-leadership-grid, footer .footer-grid, .home-about-grid")]
    .map((g) => ({
      cls: String(g.className).split(" ").filter(Boolean).slice(0, 2).join("."),
      cols: getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length,
      w: Math.round(g.getBoundingClientRect().width),
      overflows: g.scrollWidth > g.clientWidth + 1,
    }));

  const artBox = art ? r(art.i) : null;
  const naturalRatio = art ? art.i.naturalWidth / art.i.naturalHeight : null;

  return {
    vw, vh: innerHeight,
    docScrollW: doc.scrollWidth,
    hOverflow: Math.max(0, doc.scrollWidth - vw),
    overflow,
    header: r(header),
    headerPos: header ? getComputedStyle(header).position : null,
    hero: r(hero),
    slider: r(slider),
    art: artBox,
    artFit: art ? getComputedStyle(art.i).objectFit : null,
    stretchX: art && artBox ? +((artBox.w / artBox.h) / naturalRatio).toFixed(3) : null,
    heroGap: header && slider ? r(slider).t - r(header).b : null,
    heroVhPct: slider ? Math.round((r(slider).h / innerHeight) * 100) : null,
    prev: r(prev), next: r(next), dots: r(dots),
    arrowOverHotspot: hotspot ? (overlaps(r(prev), r(hotspot)) || overlaps(r(next), r(hotspot))) : null,
    hotspot: r(hotspot),
    arrowsOnScreen: prev && next ? r(prev).l >= 0 && r(next).r <= vw : null,
    dotsCentred: dots ? Math.abs((r(dots).l + r(dots).r) / 2 - vw / 2) <= 2 : null,
    whatsapp: waBox,
    waBubble,
    waRightGap: waBox ? vw - waBox.r : null,
    waBottomGap: waBox ? innerHeight - waBox.b : null,
    smallTaps,
    grids,
  };
})()`;

const browser = await launch();
const page = await pageConnection(browser.port);
let problems = 0;

for (const vp of VIEWPORTS) {
  await setViewport(page, undefined, vp.w, vp.h, vp.mobile);
  /*
   * Device metrics alone do not switch the page to pointer: coarse, so every
   * `@media (pointer: coarse)` tap-target rule stayed inert and the audit
   * reported 26px dots that are 44px on a real phone. Emulating touch makes
   * the measurement match the device.
   */
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: vp.mobile, maxTouchPoints: 5 });
  await page.send("Emulation.setEmitTouchEventsForMouse", { enabled: vp.mobile, configuration: vp.mobile ? "mobile" : "desktop" });
  await goto(page, undefined, `${BASE}/`, { waitMs: 1500 });
  const d = await evaluate(page, undefined, PROBE);

  const issues = [];
  if (d.hOverflow > 0) issues.push(`h-overflow ${d.hOverflow}px`);
  if (d.heroGap !== 0) issues.push(`hero gap ${d.heroGap}px`);
  if (d.arrowsOnScreen === false) issues.push("arrow off-screen");
  if (d.arrowOverHotspot) issues.push("arrow covers Shop Now");
  if (d.dotsCentred === false) issues.push("dots not centred");
  if (vp.mobile && d.smallTaps.length) issues.push(`${d.smallTaps.length} small tap target(s)`);
  if (d.grids.some((g) => g.overflows)) issues.push("grid overflows");
  if (vp.mobile && d.heroVhPct > 85) issues.push(`hero ${d.heroVhPct}% of viewport`);
  if (issues.length) problems++;

  console.log(`\n=== ${vp.w}x${vp.h} ===  ${issues.length ? "ISSUES: " + issues.join(", ") : "clean"}`);
  console.log(`  overflow ${d.hOverflow}px ${d.overflow.length ? JSON.stringify(d.overflow) : ""}`);
  console.log(`  header   ${d.headerPos} ${JSON.stringify(d.header)}  hero gap ${d.heroGap}px`);
  console.log(`  slider   ${JSON.stringify(d.slider)}  = ${d.heroVhPct}% of viewport height`);
  console.log(`  art      ${JSON.stringify(d.art)} fit=${d.artFit} stretchX=${d.stretchX}`);
  console.log(`  arrows   prev ${JSON.stringify(d.prev)} next ${JSON.stringify(d.next)} onScreen=${d.arrowsOnScreen} overShopNow=${d.arrowOverHotspot}`);
  console.log(`  hotspot  ${JSON.stringify(d.hotspot)}`);
  console.log(`  dots     ${JSON.stringify(d.dots)} centred=${d.dotsCentred}`);
  console.log(`  whatsapp ${JSON.stringify(d.whatsapp)} rightGap=${d.waRightGap} bottomGap=${d.waBottomGap}`);
  if (vp.mobile && d.smallTaps.length) console.log(`  smallTaps ${JSON.stringify(d.smallTaps)}`);
  console.log(`  grids    ${d.grids.map((g) => `${g.cls}:${g.cols}col${g.overflows ? " OVERFLOW" : ""}`).join("  ")}`);

  if (SHOTS) {
    const full = await evaluate(page, undefined, "document.documentElement.scrollHeight");
    await setViewport(page, undefined, vp.w, Math.min(full, 16000), vp.mobile);
    await sleep(500);
    await screenshot(page, undefined, path.join(OUT, `home-${vp.w}.png`));
    await setViewport(page, undefined, vp.w, vp.h, vp.mobile);
    await sleep(200);
    await screenshot(page, undefined, path.join(OUT, `fold-${vp.w}.png`));
  }
}

browser.child.kill();
page.close();
console.log(`\n${problems ? problems + " viewport(s) with issues" : "All viewports clean"}`);
process.exit(problems ? 1 : 0);
