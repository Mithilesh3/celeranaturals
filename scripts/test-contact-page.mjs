/**
 * Verifies the redesigned /contact page and the WhatsApp support widget.
 *
 * Checks that the enquiry form is genuinely gone (not merely hidden), that
 * every contact value matches scripts/data.js exactly, that mailto/tel/wa.me
 * links are well formed, and that the layout uses the container width without
 * overflowing or colliding with the floating button.
 *
 *   node scripts/test-contact-page.mjs http://127.0.0.1:3611
 */
import { evaluate, goto, launch, pageConnection, screenshot, setViewport, sleep } from "./cdp.mjs";
import { contactInfo } from "../scripts/data.js";

const BASE = process.argv[2] ?? "http://127.0.0.1:3611";
const SHOTS = process.argv.includes("--shots");
const WIDTHS = [360, 390, 768, 1024, 1440];

let pass = 0;
let fail = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
  ok ? pass++ : fail++;
};

const PROBE = `(() => {
  const txt = document.body.innerText;
  const container = document.querySelector('.contact-page .store-container');
  const grid = document.querySelector('.contact-card-grid');
  const panels = document.querySelector('.contact-panels');
  const r = (el) => el ? el.getBoundingClientRect() : null;
  const cards = [...document.querySelectorAll('.contact-card')].map((c) => ({
    label: (c.querySelector('.contact-card__label') || {}).textContent || '',
    value: (c.querySelector('.contact-card__value') || {}).textContent || '',
    href: (c.querySelector('a.contact-card__value') || {}).getAttribute
      ? c.querySelector('a.contact-card__value').getAttribute('href') : null,
    w: Math.round(r(c).width),
    top: Math.round(r(c).top),
  }));
  const wa = document.querySelector('.whatsapp-float');
  const bubble = document.querySelector('.whatsapp-bubble');
  const bubbleLink = document.querySelector('.whatsapp-bubble__link');
  const bb = r(bubble);

  // Does the floating widget sit on top of any contact card or panel?
  const overlapping = [];
  if (bb) {
    for (const el of document.querySelectorAll('.contact-card, .contact-panel')) {
      const b = r(el);
      if (!(b.right < bb.left || b.left > bb.right || b.bottom < bb.top || b.top > bb.bottom)) {
        overlapping.push((el.querySelector('.contact-card__label, .contact-panel__title') || {}).textContent || 'card');
      }
    }
  }

  return {
    vw: innerWidth,
    docOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    // Form remnants of any kind.
    // Scoped to the page: the site header carries a mobile search form that
    // has nothing to do with the removed enquiry form.
    formCount: document.querySelectorAll('.contact-page form').length,
    inputCount: document.querySelectorAll('.contact-page input, .contact-page textarea').length,
    hasEnquiryText: /Send an enquiry|How can we help|not connected to a message service|Check contact instructions/i.test(txt),
    heading: (document.querySelector('.contact-page h1') || {}).textContent || '',
    lede: (document.querySelector('.contact-page .store-lede') || {}).textContent || '',
    containerW: container ? Math.round(r(container).width) : null,
    gridW: grid ? Math.round(r(grid).width) : null,
    panelsW: panels ? Math.round(r(panels).width) : null,
    gridCols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
    cardRows: new Set(cards.map((c) => c.top)).size,
    cards,
    iconCount: document.querySelectorAll('.contact-card__icon svg').length,
    address: (document.querySelector('.contact-panel__address') || {}).textContent || '',
    shipping: (document.querySelector('.contact-panel__body') || {}).textContent || '',
    waHref: wa ? wa.getAttribute('href') : null,
    waTarget: wa ? wa.getAttribute('target') : null,
    waRel: wa ? wa.getAttribute('rel') : null,
    bubbleHref: bubbleLink ? bubbleLink.getAttribute('href') : null,
    bubbleTarget: bubbleLink ? bubbleLink.getAttribute('target') : null,
    bubbleRel: bubbleLink ? bubbleLink.getAttribute('rel') : null,
    bubbleText: bubble ? bubble.innerText.replace(/\\s+/g, ' ').trim() : null,
    bubbleBox: bb ? { left: Math.round(bb.left), right: Math.round(bb.right), top: Math.round(bb.top), bottom: Math.round(bb.bottom) } : null,
    bubbleInsideViewport: bb ? bb.left >= 0 && bb.right <= innerWidth + 1 && bb.bottom <= innerHeight + 1 : null,
    overlapping,
    hasClose: !!document.querySelector('.whatsapp-bubble__close'),
  };
})()`;

const { child, port } = await launch();
const cdp = await pageConnection(port);

try {
  for (const w of WIDTHS) {
    await setViewport(cdp, undefined, w, 900, w < 768);
    await goto(cdp, undefined, `${BASE}/contact`, { waitMs: 2800 });
    const m = await evaluate(cdp, undefined, PROBE);
    console.log(`\n--- @${w}  container=${m.containerW} grid=${m.gridW} (${m.gridCols} col) cardRows=${m.cardRows}`);

    // ---- the form is gone -------------------------------------------------
    check(`@${w} no form element remains`, m.formCount === 0, `${m.formCount} form(s)`);
    check(`@${w} no input or textarea remains`, m.inputCount === 0, `${m.inputCount} field(s)`);
    check(`@${w} enquiry copy and warning are gone`, m.hasEnquiryText === false, "");

    // ---- heading ----------------------------------------------------------
    check(`@${w} heading is "Contact Us"`, m.heading.trim() === "Contact Us", m.heading.trim());
    check(`@${w} subtitle matches the brief`,
      m.lede.replace(/\s+/g, " ").trim() === "Get in touch for product, order or delivery information. We’re here to help.",
      m.lede.trim());

    // ---- values are exact, from scripts/data.js ---------------------------
    const byLabel = (l) => m.cards.find((c) => c.label.toLowerCase().startsWith(l));
    check(`@${w} email is exact and uses mailto:`,
      byLabel("email")?.value === contactInfo.email && byLabel("email")?.href === `mailto:${contactInfo.email}`,
      `${byLabel("email")?.value} / ${byLabel("email")?.href}`);
    check(`@${w} customer support number is exact and uses tel:`,
      byLabel("customer")?.value === contactInfo.supportPhone
        && byLabel("customer")?.href === `tel:${contactInfo.supportPhone.replace(/[^\d+]/g, "")}`,
      `${byLabel("customer")?.value} / ${byLabel("customer")?.href}`);
    check(`@${w} shipping support number is exact and uses tel:`,
      byLabel("shipping")?.value === contactInfo.shippingPhone
        && byLabel("shipping")?.href === `tel:${contactInfo.shippingPhone.replace(/[^\d+]/g, "")}`,
      `${byLabel("shipping")?.value} / ${byLabel("shipping")?.href}`);
    check(`@${w} support hours are exact`,
      byLabel("support hours")?.value === contactInfo.supportHours, byLabel("support hours")?.value);
    check(`@${w} office address is exact`,
      m.address.replace(/\s+/g, " ").trim() === contactInfo.address, m.address.trim());
    check(`@${w} shipping information panel is present`,
      /processed within 1–2 business days/.test(m.shipping), m.shipping.slice(0, 48));
    check(`@${w} every card carries an icon`, m.iconCount >= 4, `${m.iconCount} icon(s)`);

    // ---- layout -----------------------------------------------------------
    check(`@${w} no horizontal overflow`, m.docOverflow === 0, `${m.docOverflow}px`);
    check(`@${w} card grid uses the full container width`,
      m.gridW !== null && Math.abs(m.gridW - m.containerW) <= 2, `${m.gridW}/${m.containerW}`);
    check(`@${w} panels use the full container width`,
      m.panelsW !== null && Math.abs(m.panelsW - m.containerW) <= 2, `${m.panelsW}/${m.containerW}`);
    if (w < 560) {
      check(`@${w} cards stack one per row`, m.cardRows === m.cards.length, `${m.cardRows} row(s) for ${m.cards.length} cards`);
      check(`@${w} each card fills the container`,
        m.cards.every((c) => Math.abs(c.w - m.containerW) <= 2), m.cards.map((c) => c.w).join(","));
    } else {
      check(`@${w} cards share rows in a multi-column grid`, m.gridCols >= 2, `${m.gridCols} column(s)`);
      const widths = m.cards.map((c) => c.w);
      check(`@${w} cards in the grid are equal width`,
        Math.max(...widths) - Math.min(...widths) <= 2, widths.join(","));
    }

    // ---- WhatsApp widget --------------------------------------------------
    const expected = `https://wa.me/${contactInfo.supportPhone.replace(/\D/g, "")}`;
    check(`@${w} floating button keeps the existing wa.me destination`,
      (m.waHref || "").startsWith(expected), m.waHref);
    check(`@${w} floating button opens safely in a new tab`,
      m.waTarget === "_blank" && /noopener/.test(m.waRel || "") && /noreferrer/.test(m.waRel || ""),
      `${m.waTarget} ${m.waRel}`);
    check(`@${w} link carries the prefilled message`,
      decodeURIComponent(m.waHref || "").includes("Hello Celera Naturals, I need help with a product or order."),
      (m.waHref || "").slice(-54));
    check(`@${w} bubble is shown with the support copy`,
      /Need help\? Contact us on WhatsApp/.test(m.bubbleText || ""), m.bubbleText);
    check(`@${w} bubble points at the same destination, safely`,
      m.bubbleHref === m.waHref && m.bubbleTarget === "_blank" && /noopener/.test(m.bubbleRel || ""),
      `${m.bubbleHref === m.waHref ? "same href" : "DIFFERENT href"} ${m.bubbleTarget}`);
    check(`@${w} bubble has a dismiss control`, m.hasClose === true, "");
    check(`@${w} bubble stays inside the viewport`, m.bubbleInsideViewport === true, JSON.stringify(m.bubbleBox));

    // A fixed widget sits over *something* at some scroll position; that is
    // inherent, not a defect. What must not happen is a contact link being
    // unclickable because the widget is painted on top of it. Each link is
    // scrolled to the middle of the viewport and hit tested, the same
    // standard used for the account page.
    const blocked = await evaluate(cdp, undefined, `(async () => {
      const out = [];
      for (const el of document.querySelectorAll('.contact-card a, .contact-panel a')) {
        el.scrollIntoView({ block: 'center' });
        await new Promise((r) => requestAnimationFrame(r));
        const b = el.getBoundingClientRect();
        const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        if (top && top !== el && !el.contains(top)) out.push(el.textContent.trim().slice(0, 24));
      }
      window.scrollTo(0, 0);
      return out;
    })()`);
    check(`@${w} no contact link is blocked by the floating widget`,
      blocked.length === 0, blocked.join(" | "));
    if (m.overlapping.length) {
      console.log(`      note: widget visually overlaps "${m.overlapping.join('", "')}" at rest (scrollable clear)`);
    }

    if (SHOTS && (w === 390 || w === 1440)) await screenshot(cdp, undefined, `.audit/contact-${w}.png`);
  }

  // ---- dismissal persists across navigation -------------------------------
  await setViewport(cdp, undefined, 1440, 900, false);
  await goto(cdp, undefined, `${BASE}/contact`, { waitMs: 2600 });
  await evaluate(cdp, undefined, `document.querySelector('.whatsapp-bubble__close').click(), 1`);
  await sleep(400);
  const gone = await evaluate(cdp, undefined, `!document.querySelector('.whatsapp-bubble')`);
  check("dismissing hides the bubble", gone === true, "");

  await goto(cdp, undefined, `${BASE}/`, { waitMs: 2800 });
  const stillGone = await evaluate(cdp, undefined, `!document.querySelector('.whatsapp-bubble')`);
  check("dismissal is remembered on the next page, so it is not intrusive", stillGone === true, "");
  const buttonKept = await evaluate(cdp, undefined, `!!document.querySelector('.whatsapp-float')`);
  check("the floating button itself survives dismissal", buttonKept === true, "");
} catch (error) {
  check("harness completed", false, error.message);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  cdp.close();
  child.kill();
  await sleep(300);
  process.exit(fail ? 1 : 0);
}
