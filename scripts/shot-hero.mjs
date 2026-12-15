/**
 * Screenshots the homepage hero at the target viewports with autoplay PAUSED
 * (a mouse hover over the slider sets hovered=true in home-hero.tsx), so each
 * frame shows a settled slide rather than a transition caught mid-flight.
 *
 *   node scripts/shot-hero.mjs [slideIndex]
 */
import { mkdirSync } from "node:fs";
import { evaluate, goto, launch, pageConnection, screenshot, setViewport, sleep } from "./cdp.mjs";

const OUT = ".audit/hero";
mkdirSync(OUT, { recursive: true });
const SLIDE = Number(process.argv[2] ?? 0);
const VPS = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [768, 1024, true], [390, 844, true]];

const b = await launch();
const p = await pageConnection(b.port);

for (const [w, h, m] of VPS) {
  await setViewport(p, undefined, w, h, !!m);
  await goto(p, undefined, "http://localhost:3171/");
  await sleep(700);
  // Hover the slider to stop autoplay, then pick the slide under test.
  const rect = await evaluate(p, undefined, "(() => { const r = document.querySelector('.home-hero-slider').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
  for (const type of ["mouseMoved", "mouseMoved"]) {
    await p.send("Input.dispatchMouseEvent", { type, x: rect.x, y: rect.y, button: "none", pointerType: "mouse" });
    await sleep(120);
  }
  await evaluate(p, undefined, `document.querySelectorAll('.home-hero-dots button')[${SLIDE}].click()`);
  await sleep(900);
  await screenshot(p, undefined, `${OUT}/slide${SLIDE}-${w}x${h}.png`);
}

b.child.kill();
p.close();
