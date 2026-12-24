import type { KeywordPage, KeywordSlug } from "@/content/keyword-pages/he";

/**
 * English versions of the search-term pages (content/keyword-pages/he.ts).
 *
 * Only some terms have one. A slug that is missing here stays Hebrew only, and
 * /en/<slug> redirects to the entry's enFallback. A slug that is here gets a real
 * English page with hreflang links both ways.
 *
 * The copy translates the approved Hebrew page; change the Hebrew first, then here.
 * Every fact (prices, hours, the NUX figures) comes from the existing site.
 */
export const keywordPagesEn: Partial<Record<KeywordSlug, KeywordPage>> = {
  "executive-personal-and-business-operations": {
    slug: "executive-personal-and-business-operations",
    datePublished: "2026-12-24",
    metaTitle: "Personal and Business Tasks for CEOs, No New Hire | Ankora",
    metaDescription:
      "CEOs and founders in Israel hand personal and business tasks to one dedicated operations manager, without a hire. ₪135 to ₪180 per hour excl. VAT.",
    eyebrow: "Personal and business tasks for CEOs",
    title: "Personal and business task management for CEOs and founders, without hiring another employee",
    sub: "One operations manager for the home and the company, one report, and payment only for hours actually worked.",
    directAnswer:
      "CEOs and founders in Israel can hand their personal and business tasks to one dedicated operations manager, without hiring anyone. At Ankora, the operations manager takes end-to-end ownership of vendors, travel, bureaucracy, the household and company operations. You pay only for hours actually worked: ₪135 to ₪180 per hour excluding VAT, from 10 hours a month.",
    sections: [
      {
        title: "Why the personal and the business blur for a CEO",
        paragraphs: [
          {
            text: "A CEO or founder is the same person who deals with the contractor renovating the house and the office supplier, the passport renewal and the documents for the accountant. A personal assistant usually covers one side and an office manager covers the other. Whatever falls between them comes back to the CEO.",
          },
        ],
      },
      {
        title: "What you can hand over on the personal side",
        items: [
          "Vendors: contractors, renovations, gardener and cleaning",
          "Travel: family holidays, passports and visas",
          "Paperwork: insurance, renewals and government offices",
          "The home: repairs, deliveries and maintenance",
          "Follow-up: appointments and recurring commitments",
        ],
      },
      {
        title: "What you can hand over on the business side",
        items: [
          "Vendors: office suppliers, purchasing and service contracts",
          "Travel: business trips for several people",
          "Paperwork: invoices, receipts and documents for the accountant",
          "The office: office moves and equipment for new employees",
          "Follow-up: subscriptions, renewal dates and reporting",
        ],
      },
      {
        title: "Why not simply hire a personal assistant",
        paragraphs: [
          {
            text: "A senior personal assistant costs an employer in Israel about ₪18,600 to ₪24,000 a month, including employer costs. At Ankora, 10 to 40 hours of work a month cost ₪1,800 to ₪6,800 excluding VAT. No recruiting, no employer obligations, and you can stop in any month.",
          },
          {
            text: "Oren Rubin, founder and CEO of NUX, considered hiring an operations person and found three problems: the responsibility stays with the CEO, a new employee has to learn everything from scratch, and a small company does not need a full-time role. In his words, Ankora costs 30% to 50% less than an in-house hire.",
          },
        ],
        link: { label: "See the pricing page", href: "/pricing" },
      },
      {
        title: "How it works",
        paragraphs: [
          {
            text: "Everything goes through the same operations manager and shows up in the same report. Decisions and expenses come to you for approval. Everything else gets closed without coming back to you.",
          },
        ],
        items: [
          "A twenty-minute intro call, with no commitment.",
          "Mapping the areas that move over, personal and business.",
          "A dedicated operations manager takes ownership, backed by AI follow-up.",
          "A weekly half-hour meeting: only what needs your decision, with options ready.",
          "An hours report accurate to the minute, with a description of every task.",
        ],
      },
      {
        title: "An example: NUX",
        paragraphs: [
          {
            text: "NUX, a US-Israeli company of about ten employees, handed Ankora ten operational areas in both countries: payroll, vendor payments, receipts, the office, purchasing and reporting. The month now closes by the 5th of the next month, and every manager gained 15% more capacity on average.",
          },
        ],
        link: { label: "Read the customer stories", href: "/customer-stories" },
      },
      {
        title: "When it is not the right fit",
        paragraphs: [
          {
            text: "When you need someone physically next to you for most of the day, or when the work is mostly hands-on execution rather than coordination. Then a full-time employee will fit better.",
          },
        ],
      },
    ],
    faq: [
      { q: "Do I need to employ someone?", a: "No. Ankora is an outside service. No salary, no pension contributions and no onboarding." },
      { q: "Does the same manager handle both the home and the company?", a: "Yes. That is the point: one contact, one report." },
      { q: "Who approves expenses?", a: "You do. The operations manager prepares a comparison and a recommendation, and every financial decision goes through you." },
      { q: "Do you replace the accountant?", a: "No. We make sure your accountant gets everything they need on time." },
      { q: "How fast can we start?", a: "Most areas move over within a few days of the intro call." },
      { q: "Where do you operate?", a: "Across Israel." },
    ],
    related: [
      { label: "What is Personal Operations Management", href: "/personal-operations-management" },
      { label: "Personal assistant for executives", href: "/personal-assistant-for-executives" },
      { label: "Ankora vs. a personal assistant", href: "/ankora-vs-personal-assistant" },
      { label: "Solution for growing companies", href: "/solutions/companies" },
      { label: "Pricing", href: "/pricing" },
    ],
    serviceType: "Personal and business operations management for executives",
    enFallback: "/en/personal-assistant-for-executives",
    ctaTitle: "Want the personal and the business in one place?",
    ctaBody: "A 20-minute intro call, with no commitment.",
    cta: "Book an intro call",
  },
};
