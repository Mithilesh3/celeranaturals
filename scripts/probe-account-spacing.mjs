/**
 * Measures the vertical rhythm of the account page from the navbar down, so
 * the "large white space below the navbar" can be attributed to a specific
 * rule instead of guessed at, and so trailing whitespace at the foot of the
 * page is measured rather than eyeballed.
 *
 *   node scripts/probe-account-spacing.mjs http://127.0.0.1:3531 [width...]
 */
import { evaluate, goto, launch, pageConnection, setViewport, sleep } from "./cdp.mjs";
import { signInThrowaway } from "./qa-signin.mjs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3531";
const WIDTHS = process.argv.slice(3).map(Number).filter(Boolean);
const SIZES = WIDTHS.length ? WIDTHS : [390, 768, 1440];

const PROBE = `(() => {
  const pick = (sel) => document.querySelector(sel);
  const box = (sel) => { const el = pick(sel); if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY), h: Math.round(b.height) }; };

  const header = pick('.site-header');
  const main = pick('main.store-page');
  const mcs = main ? getComputedStyle(main) : null;
  const headerB = header ? Math.round(header.getBoundingClientRect().bottom + scrollY) : 0;

  const crumb = box('.store-breadcrumb');
  const head = box('.page-head');
  const h1 = box('.page-head h1') || box('.store-page h1');
  const lede = box('.store-lede');
  const welcome = box('.account-welcome');
  const tabbar = box('.account-tabbar');
  const panels = [...document.querySelectorAll('.account-page .panel')].map((p) => {
    const b = p.getBoundingClientRect();
    return { top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY) };
  });
  const signout = box('.account-signout');
  const footer = box('footer') || box('.site-footer');

  const lastContent = Math.max(
    signout ? signout.bottom : 0,
    panels.length ? Math.max(...panels.map((p) => p.bottom)) : 0,
  );

  return {
    vw: innerWidth,
    headerBottom: headerB,
    mainPadTop: mcs ? mcs.paddingTop : null,
    mainPadBottom: mcs ? mcs.paddingBottom : null,
    mainTop: main ? Math.round(main.getBoundingClientRect().top + scrollY) : null,
    crumb, head, h1, lede, welcome, tabbar, signout, footer,
    firstContentTop: crumb ? crumb.top : (h1 ? h1.top : null),
    gapBelowNavbar: (crumb ? crumb.top : (h1 ? h1.top : 0)) - headerB,
    lastContentBottom: lastContent,
    footerTop: footer ? footer.top : null,
    tailWhitespace: footer ? footer.top - lastContent : null,
    docHeight: document.documentElement.scrollHeight,
  };
})()`;

const { child, port } = await launch();
const cdp = await pageConnection(port);
let session = null;

try {
  await setViewport(cdp, undefined, 1440, 900, false);
  session = await signInThrowaway(cdp, BASE, "qa-space");
  if (!session.ok) throw new Error("sign-in failed");

  for (const w of SIZES) {
    await setViewport(cdp, undefined, w, 900, w < 768);
    await goto(cdp, undefined, `${BASE}/account`, { waitMs: 2600 });
    const m = await evaluate(cdp, undefined, PROBE);

    console.log(`\n@${m.vw}  main padding-top=${m.mainPadTop} padding-bottom=${m.mainPadBottom}`);
    console.log(`  navbar bottom          ${m.headerBottom}`);
    console.log(`  GAP BELOW NAVBAR       ${m.gapBelowNavbar}px   <= to first content`);
    const row = (name, b) => b && console.log(`    ${name.padEnd(20)} top=${String(b.top).padStart(5)} h=${String(b.h).padStart(4)}`);
    row("breadcrumb", m.crumb);
    row("page-head", m.head);
    row("h1", m.h1);
    row("lede", m.lede);
    row("welcome panel", m.welcome);
    row("tab bar", m.tabbar);
    row("sign out", m.signout);
    console.log(`  last content bottom    ${m.lastContentBottom}`);
    console.log(`  footer top             ${m.footerTop}`);
    console.log(`  TRAILING WHITESPACE    ${m.tailWhitespace}px`);
    console.log(`  document height        ${m.docHeight}`);
  }
} catch (error) {
  console.error("probe failed:", error && error.message ? error.message : error);
} finally {
  cdp.close();
  child.kill();
  if (session) await session.cleanup();
  await sleep(300);
  process.exit(0);
}
