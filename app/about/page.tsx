import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getActiveCategories } from "../../lib/catalog-server";
import { imageSrc } from "../../lib/catalog";

export const metadata: Metadata = { title: "About Us | Celera Naturals", description: "Learn about Celera Naturals and Celera Healthcare." };

const leadershipTeam = [
  {
    name: "Neeraj Saxena",
    role: "Founder MD & CEO",
    image: "/assets/images/leadership/enhanced/neeraj-saxena.webp",
    bio: "Served the Industry more than 35 Years primarily in Ethical Sales & Marketing. An inclination towards good rapport building with Key Opinion Leaders and team building. Managing the all-important business operations including new product launches and their scientific promotions.",
  },
  {
    name: "Deepak Bakshi",
    role: "Founder Director",
    image: "/assets/images/leadership/enhanced/deepak-bakshi.webp",
    bio: "Started the career in Pharmaceuticals and now well-established Financial Consultant. Managing the Financial Portfolios. Responsible for the future growth and exploring new avenues with financial health of Co.",
  },
  {
    name: "Sandeep Tandon",
    role: "Founder Partner",
    image: "/assets/images/leadership/enhanced/sandeep-tandon.webp",
    bio: "An expert in OTX Pharma business along with an experience of serving the Big OTC Co at various level including the Country Business Head. Holding the responsibilities of people development and market expansion.",
  },
];

/**
 * Transcribed verbatim from the company's official credentials page,
 * https://celerahealthcare.com/certificates.php. Every entry below is a
 * statutory registration or licence held by the company — none of them is an
 * endorsement, accreditation or product approval, so the labels stay literal.
 *
 * Labels and values mirror that source field for field, including the
 * registered pincode 226020, which is what that page states. Do not edit these
 * values without re-checking the source.
 *
 * Display order is no longer the source order: CREDENTIAL_GROUPS below arranges
 * the same rows into readable groups. The grouping is presentation only — the
 * ungrouped fallback there guarantees every row still renders.
 */
const COMPANY_DETAILS: Array<{ label: string; value?: string; lines?: string[]; code?: boolean }> = [
  { label: "Company Name", value: "Celera Healthcare Private Limited" },
  { label: "Company Address", value: "C-51 Kamla Nehru Nagar, Kalyanpur East Lucknow UP India Pin- 226020" },
  {
    label: "Contact Details",
    lines: [
      "Call & Whatsapp: +91 9811351137",
      "Email: info@celerahealthcare.com",
      "Website: www.celerahealthcare.com",
    ],
  },
  { label: "Importer Exporter Code", value: "AAFCC7950D", code: true },
  { label: "GST Number", value: "09AAFCC7950D1ZM", code: true },
  { label: "Udyam Reg No.", value: "UDYAM-UP-50-0058573", code: true },
  { label: "Drug Licence No. (20B)", value: "UP3220B000486", code: true },
  { label: "Drug Licence No. (21B)", value: "UP3221B000483", code: true },
  { label: "FSSAI No.", value: "12719066001186", code: true },
  { label: "CIN", value: "U74120UP2014PTC065750", code: true },
  { label: "Main Products", value: "Tablet, Capsule, Softgel Capsule, Powder, Syrup, Dry Syrup, Injection, Cream" },
];

const detailByLabel = new Map(COMPANY_DETAILS.map((row) => [row.label, row]));
const detail = (label: string) => detailByLabel.get(label);

/**
 * Groups the credential rows for display only. Any row not named here falls
 * into the trailing "Other details" group, so adding a field to
 * COMPANY_DETAILS can never silently drop it from the page.
 */
const GROUP_SPECS: Array<{ title: string; labels: string[]; wide?: boolean }> = [
  { title: "Company identity", labels: ["Company Name", "CIN", "Udyam Reg No."] },
  { title: "Tax and trade", labels: ["GST Number", "Importer Exporter Code"] },
  { title: "Licences", labels: ["Drug Licence No. (20B)", "Drug Licence No. (21B)", "FSSAI No."] },
  { title: "Registered office and contact", labels: ["Company Address", "Contact Details"] },
  { title: "Main products", labels: ["Main Products"], wide: true },
];

const groupedLabels = new Set(GROUP_SPECS.flatMap((group) => group.labels));
const CREDENTIAL_GROUPS = [
  ...GROUP_SPECS.map((group) => ({
    title: group.title,
    wide: group.wide ?? false,
    rows: group.labels.map(detail).filter((row) => row !== undefined),
  })),
  { title: "Other details", wide: true, rows: COMPANY_DETAILS.filter((row) => !groupedLabels.has(row.label)) },
].filter((group) => group.rows.length > 0);

/**
 * Section B facts. Every value is read back out of COMPANY_DETAILS or is the
 * brand name itself — nothing here is a new claim about the company.
 */
const GLANCE = [
  { label: "Legal entity", value: detail("Company Name")?.value ?? "" },
  { label: "Consumer brand", value: "Celera Naturals" },
  { label: "Registered office", value: "Lucknow, Uttar Pradesh, India" },
  { label: "Corporate identity number", value: detail("CIN")?.value ?? "", code: true },
].filter((fact) => fact.value);

/**
 * The "Main Products" value, split on its commas so it can be set as chips
 * rather than one long sentence. Presentation only — every item is the
 * verbatim text from the source value, in the source order.
 */
const PRODUCT_FORMATS = (detail("Main Products")?.value ?? "").split(",").map((part) => part.trim()).filter(Boolean);

const APPROACH = [
  { title: "Clear product information", copy: "Straightforward details help customers compare products before choosing." },
  { title: "Carefully selected range", copy: "Digestive care, vitamins, probiotics and protein in one focused collection." },
  { title: "Accessible support", copy: "Reach our team directly with product, order and delivery questions." },
];

/**
 * Transparent cut-outs, the same assets the homepage category row uses, so the
 * two surfaces show the same artwork for a category. Falls back to the
 * catalogue image for any category without one.
 */
const categoryCutouts: Record<string, string> = {
  "psyllium-husk": "/assets/images/category-cutouts/psyllium-husk.png",
  "vitamins-minerals": "/assets/images/category-cutouts/vitamins-minerals.png",
  probiotics: "/assets/images/category-cutouts/probiotics.png",
  protein: "/assets/images/category-cutouts/protein.png",
};

export default async function AboutPage() {
  const categories = await getActiveCategories().catch(() => []);

  return (
    <main className="store-page site-redesign about-page">
      <div className="store-container ab-page">
        {/* Section A — brand introduction */}
        <section className="ab-hero" aria-labelledby="ab-hero-title">
          <div className="ab-hero__copy">
            <p className="store-eyebrow">About Celera Healthcare</p>
            <h1 id="ab-hero-title">Wellness support, thoughtfully brought together.</h1>
            <p className="ab-hero__lede">
              Celera Naturals is the consumer wellness brand of Celera Healthcare. We offer focused
              nutraceutical products for everyday health needs, supported by clear product information
              and responsive customer care.
            </p>
            <div className="ab-hero__actions">
              <Link className="store-button store-button-primary" href="/shop">Explore our products</Link>
              <Link className="store-button store-button-secondary" href="/contact">Contact our team</Link>
            </div>
          </div>
          <div className="ab-hero__media">
            <Image
              src="/assets/images/hero/pharmacy-bg-3.jpg"
              alt="Healthcare products arranged on pharmacy shelves"
              width={2200}
              height={1469}
              sizes="(max-width: 900px) 100vw, (max-width: 1340px) 45vw, 580px"
              priority
            />
          </div>
        </section>

        {/* Section B — company at a glance */}
        <section className="ab-section ab-glance" aria-labelledby="ab-glance-title">
          <div className="ab-section__head">
            <p className="store-eyebrow">Company at a glance</p>
            <h2 id="ab-glance-title">The company behind the brand.</h2>
          </div>

          <dl className="ab-glance__grid">
            {GLANCE.map((fact) => (
              <div className="ab-glance__item" key={fact.label}>
                <dt>{fact.label}</dt>
                <dd className={fact.code ? "ab-mono" : undefined}>{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="ab-section" aria-labelledby="ab-leadership-title">
          <div className="ab-section__head">
            <p className="store-eyebrow">The people behind Celera</p>
            <h2 id="ab-leadership-title">Meet Our Leadership Team</h2>
          </div>
          <div className="ab-leadership-grid">
            {leadershipTeam.map((person) => (
              <article className="ab-leadership-card" key={person.name}>
                <div className="ab-leadership-photo">
                  <Image src={person.image} alt={person.name} width={500} height={480}
                    sizes="(max-width: 560px) 36vw, (max-width: 760px) 45vw, (max-width: 1200px) 32vw, 380px" />
                </div>
                <div className="ab-leadership-info">
                  <h3>{person.name}</h3>
                  <p className="ab-leadership-role">{person.role}</p>
                  <p className="ab-leadership-bio">{person.bio}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Section C — registrations and compliance */}
        <section className="ab-section ab-compliance" aria-labelledby="ab-compliance-title">
          <div className="ab-section__head">
            <p className="store-eyebrow">Registrations &amp; compliance</p>
            <h2 id="ab-compliance-title">Our registrations and certifications.</h2>
            <p className="ab-section__lede">
              Company credentials and registrations supporting our commitment to quality and compliance.
            </p>
          </div>

          <div className="ab-compliance__groups">
            {CREDENTIAL_GROUPS.map((group) => (
              <section className={group.wide ? "ab-cred-group ab-cred-group--wide" : "ab-cred-group"} key={group.title}>
                <h3 className="ab-cred-group__title">{group.title}</h3>
                <dl className="ab-cred-list">
                  {group.rows.map((row) => (
                    <div className="ab-cred-row" key={row.label}>
                      {/* A one-field group is already titled by its only label.
                          The term stays in the accessibility tree so the
                          definition list is still well formed. */}
                      <dt className={group.rows.length === 1 ? "store-sr-only" : undefined}>{row.label}</dt>
                      <dd>
                        {row.lines
                          ? row.lines.map((line) => <span className="ab-cred-line" key={line}>{line}</span>)
                          : row.code
                            ? <span className="ab-mono ab-cred-code">{row.value}</span>
                            : row.label === "Main Products"
                              ? <ul className="ab-cred-chips">{PRODUCT_FORMATS.map((format) => <li key={format}>{format}</li>)}</ul>
                              : row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>

          <p className="ab-compliance__note">
            These are statutory registrations and licences held by Celera Healthcare Private Limited.
            They are not product approvals or endorsements.
          </p>
        </section>

        {/* Section D — product range */}
        {categories.length > 0 && (
          <section className="ab-section ab-range" aria-labelledby="ab-range-title">
            <div className="ab-section__head ab-section__head--row">
              <div>
                <p className="store-eyebrow">Our product range</p>
                <h2 id="ab-range-title">Everyday categories, one trusted place.</h2>
                <p className="ab-section__lede">Explore products by the kind of wellness support you are looking for.</p>
              </div>
              <Link className="store-text-link" href="/shop">View all products →</Link>
            </div>

            <div className="ab-range__grid">
              {categories.map((category) => {
                const src = categoryCutouts[category.id] ?? (category.image ? imageSrc(category.image) : null);
                return (
                  <Link className="ab-range-card" href={`/shop?category=${category.slug}`} key={category.id}>
                    <span className="ab-range-card__media">
                      {src && (
                        <Image
                          src={src}
                          alt=""
                          width={1254}
                          height={1254}
                          sizes="(max-width: 700px) 42vw, (max-width: 820px) 44vw, (max-width: 1100px) 30vw, 270px"
                          loading="lazy"
                          unoptimized={src.startsWith("http")}
                        />
                      )}
                    </span>
                    <span className="ab-range-card__body">
                      <span className="ab-range-card__name">{category.name}</span>
                      <span className="ab-range-card__copy">{category.description}</span>
                      <span className="ab-range-card__cta">Explore category <span aria-hidden="true">→</span></span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Section E — our approach */}
        <section className="ab-section ab-approach" aria-labelledby="ab-approach-title">
          <div className="ab-approach__media">
            <Image
              src="/assets/images/hero/final-pharmacy-hero-clean-20260903.jpg"
              alt="A well-stocked healthcare and pharmacy setting"
              width={2200}
              height={1469}
              sizes="(max-width: 900px) 100vw, (max-width: 1340px) 42vw, 520px"
              loading="lazy"
            />
          </div>
          <div className="ab-approach__copy">
            <p className="store-eyebrow">Our approach</p>
            <h2 id="ab-approach-title">Useful information. Thoughtful choices.</h2>
            <p className="ab-section__lede">
              We keep the range organized around recognizable wellness categories, with product details
              and support access available before and after purchase.
            </p>
            <ol className="ab-approach__list">
              {APPROACH.map((item, index) => (
                <li key={item.title}>
                  <span className="ab-approach__num" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                  <span className="ab-approach__text">
                    <strong>{item.title}</strong>
                    <span>{item.copy}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Section F — contact CTA */}
        <section className="ab-cta" aria-labelledby="ab-cta-title">
          <div>
            <p className="store-eyebrow">Here to help</p>
            <h2 id="ab-cta-title">Have a question about a product?</h2>
            <p>Our team can help with product information and delivery enquiries.</p>
          </div>
          <Link className="store-button store-button-light" href="/contact">Contact our team</Link>
        </section>
      </div>
    </main>
  );
}
