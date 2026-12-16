"use client";

import { useEffect, useState } from "react";
import { contactInfo } from "../../scripts/data.js";

/**
 * Floating WhatsApp support entry point.
 *
 * The destination is unchanged: wa.me/<supportPhone digits>, read from
 * contactInfo in scripts/data.js exactly as before. No number is hardcoded
 * here and none was invented — only the prefilled text is new.
 */
const businessNumber = contactInfo.supportPhone.replace(/\D/g, "");
const PREFILL = "Hello Celera Naturals, I need help with a product or order.";
const WHATSAPP_HREF = `https://wa.me/${businessNumber}?text=${encodeURIComponent(PREFILL)}`;

/** Dismissal is remembered for the tab's session, so the bubble does not
 *  reappear on every navigation. sessionStorage rather than localStorage: a
 *  returning visitor on a later visit should still be offered support. */
const DISMISS_KEY = "celera:wa-bubble-dismissed";

export function WhatsAppButton() {
  // Starts hidden and is shown after mount. Rendering it on the server would
  // flash the bubble for a visitor who already dismissed it, since
  // sessionStorage cannot be read until the client runs.
  const [showBubble, setShowBubble] = useState(false);

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = window.sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      // Private-mode storage failures must not cost the visitor the button.
    }
    if (dismissed) return;
    // Short delay so the bubble does not compete with the page's first paint.
    const show = window.setTimeout(() => setShowBubble(true), 1200);
    /*
     * Auto-retire the bubble after a few seconds.
     *
     * It is position: fixed and, on a 360px screen, 278px wide — measured
     * sitting over the "Shop by Category" row and its tiles for as long as
     * the visitor stayed on the page. Waiting for an explicit dismissal meant
     * a phone visitor who ignored it browsed the whole homepage with the
     * bottom strip covered.
     *
     * The dismissal flag is deliberately NOT written here: this is the
     * message retiring itself, not the visitor refusing it, so it is offered
     * again on the next page. The button itself never goes away.
     */
    const hide = window.setTimeout(() => setShowBubble(false), 1200 + 9000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, []);

  const dismiss = () => {
    setShowBubble(false);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Ignored: dismissing still works for this render.
    }
  };

  return (
    <div className="whatsapp-dock">
      {showBubble && (
        <div className="whatsapp-bubble">
          <a
            className="whatsapp-bubble__link"
            href={WHATSAPP_HREF}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="whatsapp-bubble__title">Need help? Contact us on WhatsApp</span>
            <span className="whatsapp-bubble__sub">Product, order or delivery support</span>
          </a>
          <button
            className="whatsapp-bubble__close"
            type="button"
            onClick={dismiss}
            aria-label="Dismiss the WhatsApp support message"
          >
            ×
          </button>
        </div>
      )}

      <a
        className="whatsapp-float"
        href={WHATSAPP_HREF}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat with Celera Naturals on WhatsApp"
      >
        <span className="store-sr-only">Chat with Celera Naturals on WhatsApp</span>
        <span className="whatsapp-float-icon" aria-hidden="true">
          <svg aria-hidden="true" viewBox="0 0 32 32" focusable="false">
            <path fill="none" stroke="#FFFFFF" strokeWidth="1.7" strokeLinejoin="round" d="M16.03 3.2c-7.02 0-12.72 5.69-12.72 12.72 0 2.24.59 4.43 1.71 6.36L3.2 28.8l6.69-1.75a12.69 12.69 0 0 0 6.14 1.57h.01c7.02 0 12.72-5.69 12.72-12.72S23.05 3.2 16.03 3.2z" />
            <path fill="#FFFFFF" d="M23.28 19.2c-.39-.2-2.29-1.13-2.65-1.26-.35-.13-.61-.2-.87.2-.26.39-1 1.26-1.23 1.52-.22.26-.45.29-.84.1-.39-.2-1.66-.61-3.16-1.95-1.17-1.04-1.96-2.32-2.19-2.71-.23-.39-.03-.6.17-.8.18-.18.39-.45.58-.68.19-.22.26-.39.39-.65.13-.26.07-.49-.03-.68-.1-.2-.87-2.1-1.19-2.88-.32-.77-.64-.65-.87-.66h-.74c-.26 0-.68.1-1.03.49-.35.39-1.35 1.32-1.35 3.22s1.38 3.74 1.58 4c.19.26 2.71 4.14 6.56 5.8.92.4 1.64.64 2.2.82.93.3 1.78.26 2.45.16.75-.11 2.29-.94 2.62-1.84.32-.9.32-1.67.23-1.84-.1-.16-.36-.26-.75-.45z" />
          </svg>
        </span>
      </a>
    </div>
  );
}
