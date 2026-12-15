// Read-only production-build smoke checks: mobile/desktop checkout and an
// invalid order URL followed by a refresh. No payment is initiated.
import { evaluate, goto, launch, pageConnection, setViewport, sleep } from "./cdp.mjs";

const base = process.argv[2] ?? "http://localhost:3171";
const browser = await launch();
let cdp;
const exceptions = [];
try {
  cdp = await pageConnection(browser.port);
  cdp.on("Runtime.exceptionThrown", ({ exceptionDetails }) => exceptions.push(exceptionDetails?.text ?? "client exception"));
  for (const viewport of [
    { name: "mobile", width: 390, height: 844, mobile: true },
    { name: "desktop", width: 1280, height: 800, mobile: false },
  ]) {
    await setViewport(cdp, undefined, viewport.width, viewport.height, viewport.mobile);
    await goto(cdp, undefined, `${base}/checkout`, { waitMs: 1200 });
    const result = await evaluate(cdp, undefined, `(() => ({
      title: document.querySelector('h1')?.textContent?.trim() ?? null,
      width: document.documentElement.scrollWidth,
      viewport: innerWidth,
      appError: /Application error/i.test(document.body.innerText),
    }))()`);
    console.log(`${viewport.name} checkout: ${JSON.stringify(result)}`);
    if (!result.title || result.appError || result.width > result.viewport + 1) process.exitCode = 1;
  }
  await goto(cdp, undefined, `${base}/order/invalid%2Fid`, { waitMs: 900 });
  await cdp.send("Page.reload", { ignoreCache: true });
  await sleep(1200);
  const invalidOrder = await evaluate(cdp, undefined, `(() => ({
    bodyPresent: Boolean(document.body),
    appError: /Application error/i.test(document.body.innerText),
  }))()`);
  console.log(`invalid order refresh: ${JSON.stringify(invalidOrder)}`);
  if (!invalidOrder.bodyPresent || invalidOrder.appError || exceptions.length) process.exitCode = 1;
  console.log(`client exceptions: ${exceptions.length}`);
} finally {
  cdp?.close();
  browser.child.kill();
  // The lightweight CDP wrapper leaves command timeout timers queued; all
  // checks are complete here, so let their result determine the process exit.
  process.exit(process.exitCode ?? 0);
}
