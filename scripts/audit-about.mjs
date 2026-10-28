/**
 * About page audit: measures the redesigned /about in a real browser at the
 * breakpoints the redesign targets, checks for horizontal overflow, verifies
 * every image actually decoded, and lists the links so none is left dead.
 *
 *   node scripts/audit-about.mjs [http://localhost:3171] [--shots]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { evaluate, goto, launch, pageConnection, screenshot, setViewport, sleep } from "./cdp.mjs";

const BASE = process.argv[2]?.startsWith("http") ? process.argv[2] : "http://localhost:3171";
const SHOTS = process.argv.includes("--shots");
const OUT = path.join(process.cwd(), ".audit", "about");
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: "360", width: 360, height: 780, mobile: true },
  { name: "390", width: 390, height: 844, mobile: true },
  { name: "430", width: 430, height: 932, mobile: true },
  { name: "768", width: 768, height: 1024, mobile: true },
  { name: "1024", width: 1024, height: 768, mobile: false },
  { name: "1440", width: 1440, height: 900, mobile: false },
  { name: "1920", width: 1920, height: 1080, mobile: false },
];

const probe = `(() => {
  const doc = document.documentElement;
  const overflow = [...document.querySelectorAll("main *")]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && (r.right > doc.clientWidth + 1 || r.left < -1))
    .map(({ el, r }) => el.tagName.toLowerCase() + "." + (el.className || "").toString().split(" ").filter(Boolean).join(".") + " [" + Math.round(r.left) + "," + Math.round(r.right) + "]")
    .slice(0, 8);
  const images = [...document.querySelectorAll("main img")].map((img) => ({
    src: img.currentSrc || img.src,
    ok: img.complete && img.naturalWidth > 0,
    natural: img.naturalWidth + "x" + img.naturalHeight,
    box: Math.round(img.getBoundingClientRect().width) + "x" + Math.round(img.getBoundingClientRect().height),
  }));
  const smallTaps = [...document.querySelectorAll("main a, main button")]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0 && r.height < 32)
    .map(({ el }) => (el.textContent || "").trim().slice(0, 40));
  return {
    scrollWidth: doc.scrollWidth,
    clientWidth: doc.clientWidth,
    overflow,
    images,
    smallTaps,
    sections: [...document.querySelectorAll("main .store-container > section")].map((s) => s.className),
    links: [...document.querySelectorAll("main a")].map((a) => a.getAttribute("href")),
    headings: [...document.querySelectorAll("main h1, main h2, main h3")].map((h) => h.tagName + ": " + h.textContent.trim()),
    text: document.querySelector("main").innerText,
  };
})()`;

const browser = await launch();
const page = await pageConnection(browser.port);
let failures = 0;

for (const vp of VIEWPORTS) {
  await setViewport(page, undefined, vp.width, vp.height, vp.mobile);
  await goto(page, undefined, BASE + "/about");
  // Scroll the whole page first: the below-fold images are lazy, so measuring
  // straight after load would report them as broken when they simply had not
  // been requested yet.
  await evaluate(page, undefined, "(async () => { const step = innerHeight * 0.8; for (let y = 0; y < document.body.scrollHeight; y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } scrollTo(0, 0); })()");
  await sleep(1500);
  const r = await evaluate(page, undefined, probe);
  const overflows = r.scrollWidth > r.clientWidth + 1;
  const badImages = r.images.filter((i) => !i.ok);
  // Tap-target size only matters where fingers are the input device; a text
  // link beside a desktop heading is legitimately text-height.
  const smallTaps = vp.mobile ? r.smallTaps : [];
  if (overflows || badImages.length || smallTaps.length) failures++;
  console.log(`\n=== ${vp.name}px ===`);
  console.log(`  scroll ${r.scrollWidth} / client ${r.clientWidth} ${overflows ? "OVERFLOW" : "ok"}`);
  if (r.overflow.length) console.log("  offenders:", r.overflow);
  console.log(`  images: ${r.images.length}, broken: ${badImages.length}`);
  for (const img of r.images) console.log(`    ${img.ok ? "ok " : "BAD"} ${img.box} natural ${img.natural} ${img.src.slice(0, 90)}`);
  if (smallTaps.length) console.log("  tap targets under 32px:", smallTaps);
  if (vp.name === "1440") {
    console.log("  sections:", r.sections);
    console.log("  headings:", r.headings);
    console.log("  links:", [...new Set(r.links)]);
    writeFileSync(path.join(OUT, "about-text.txt"), r.text, "utf8");
  }
  if (SHOTS) {
    // captureScreenshot does not go beyond the viewport, so grow the viewport
    // to the full document height for the shot and then restore it.
    const full = await evaluate(page, undefined, "document.documentElement.scrollHeight");
    await setViewport(page, undefined, vp.width, Math.min(full, 16000), vp.mobile);
    await sleep(400);
    await screenshot(page, undefined, path.join(OUT, `about-${vp.name}.png`));
  }
}

browser.child.kill();
page.close();
console.log(`\n${failures ? failures + " viewport(s) with issues" : "All viewports clean"}`);
process.exit(failures ? 1 : 0);
