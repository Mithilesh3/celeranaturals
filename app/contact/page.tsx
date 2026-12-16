import type { ReactNode } from "react";
import { contactInfo } from "../../scripts/data.js";

/**
 * Every value shown here comes from contactInfo in scripts/data.js, which is
 * the same source the footer and the WhatsApp button already read. Nothing is
 * hardcoded, so the email, both numbers, the office address and the support
 * hours cannot drift apart between surfaces.
 *
 * This is a server component. The page used to be a client component purely to
 * hold useState for the enquiry form's "nothing was sent" notice; with the form
 * gone there is no state, no event handler and no reason to ship it to the
 * browser.
 */

/**
 * Lucide-style inline icons, stroked on currentColor.
 *
 * The project has no icon package installed — account-menu.tsx and
 * site-header.tsx already draw their icons this way — so these follow the same
 * convention rather than adding a dependency for four glyphs.
 */
const icons = {
  mail: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m2 7 10 6 10-6" />
    </>
  ),
  phone: (
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.4-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z" />
  ),
  truck: (
    <>
      <path d="M14 17V5a1 1 0 0 0-1-1H2a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h1" />
      <path d="M14 8h4.1a1 1 0 0 1 .8.4l2.9 3.8a1 1 0 0 1 .2.6V16a1 1 0 0 1-1 1h-1" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="17.5" r="2.5" />
    </>
  ),
  mapPin: (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  package: (
    <>
      <path d="M21 8.5v7a1.5 1.5 0 0 1-.8 1.3l-7 3.8a1.5 1.5 0 0 1-1.4 0l-7-3.8A1.5 1.5 0 0 1 3 15.5v-7a1.5 1.5 0 0 1 .8-1.3l7-3.8a1.5 1.5 0 0 1 1.4 0l7 3.8A1.5 1.5 0 0 1 21 8.5Z" />
      <path d="m3.3 7.6 8.7 4.8 8.7-4.8M12 21v-8.6" />
    </>
  ),
} satisfies Record<string, ReactNode>;

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <span className="contact-card__icon" aria-hidden="true">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        {icons[name]}
      </svg>
    </span>
  );
}

/** Strips spaces and punctuation for tel: without altering the displayed text. */
const telHref = (display: string) => `tel:${display.replace(/[^\d+]/g, "")}`;

const CARDS = [
  {
    icon: "mail" as const,
    label: "Email",
    value: contactInfo.email,
    href: `mailto:${contactInfo.email}`,
    hint: "We usually reply within one business day.",
  },
  {
    icon: "phone" as const,
    label: "Customer support",
    value: contactInfo.supportPhone,
    href: telHref(contactInfo.supportPhone),
    hint: "Product questions and order help.",
  },
  {
    icon: "truck" as const,
    label: "Shipping support",
    value: contactInfo.shippingPhone,
    href: telHref(contactInfo.shippingPhone),
    hint: "Dispatch, tracking and delivery queries.",
  },
  {
    icon: "clock" as const,
    label: "Support hours",
    value: contactInfo.supportHours,
    href: null,
    hint: "Closed on Sundays and public holidays.",
  },
];

export default function ContactPage() {
  return (
    <main className="store-page site-redesign contact-page">
      <div className="store-container">
        <header className="store-page-heading contact-heading">
          <div>
            <p className="store-eyebrow">We&rsquo;re here to help</p>
            <h1>Contact Us</h1>
            <p className="store-lede">
              Get in touch for product, order or delivery information. We&rsquo;re here to help.
            </p>
          </div>
        </header>

        <section className="contact-card-grid" aria-label="Contact details">
          {CARDS.map((card) => (
            <article className="contact-card" key={card.label}>
              <Icon name={card.icon} />
              <p className="contact-card__label">{card.label}</p>
              {card.href ? (
                <a className="contact-card__value" href={card.href}>{card.value}</a>
              ) : (
                <p className="contact-card__value">{card.value}</p>
              )}
              <p className="contact-card__hint">{card.hint}</p>
            </article>
          ))}
        </section>

        <div className="contact-panels">
          <article className="contact-panel contact-panel--office">
            <Icon name="mapPin" />
            <div>
              <h2 className="contact-panel__title">Office</h2>
              <address className="contact-panel__address">{contactInfo.address}</address>
              <p className="contact-panel__note">{contactInfo.company}</p>
            </div>
          </article>

          <article className="contact-panel contact-panel--shipping">
            <Icon name="package" />
            <div>
              <h2 className="contact-panel__title">Shipping information</h2>
              <p className="contact-panel__body">
                Orders are typically processed within 1&ndash;2 business days. Delivery estimates vary by destination.
              </p>
            </div>
          </article>
        </div>
      </div>
    </main>
  );
}
