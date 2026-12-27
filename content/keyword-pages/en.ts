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
  "dealing-with-authorities": {
    slug: "dealing-with-authorities",
    datePublished: "2026-12-27",
    metaTitle: "Israeli Bureaucracy, Handled for You | Ankora",
    metaDescription:
      "A dedicated operations manager deals with Israeli government offices for you: forms, documents, appointments and follow-up. Pay only for time worked.",
    eyebrow: "Dealing with the authorities",
    title: "Someone to deal with Israeli government offices on your behalf",
    sub: "One operations manager prepares, contacts and follows up until the matter is closed. Only the signature and the decision come to you.",
    directAnswer:
      "Yes, there is a service in Israel that deals with government offices and bureaucracy for you. At Ankora, a dedicated operations manager handles the operational side with the Tax Authority, National Insurance (Bituach Leumi), the municipality and the Licensing Office: finding out what is required, filling in forms, collecting documents, booking appointments, contacting call centres and following up until the matter is closed. Signatures and personal identification stay with you, and professional representation stays with your accountant, tax adviser or lawyer. You pay only for time actually worked: ₪135 to ₪180 per hour excluding VAT.",
    sections: [
      {
        title: "Which offices we deal with",
        paragraphs: [
          {
            lead: "Income tax and VAT.",
            text: "Scheduling meetings, collecting certificates and following up on requests. Your accountant gets what they need on time, and the filing itself stays with them.",
          },
          {
            lead: "National Insurance (Bituach Leumi).",
            text: "Preparing forms, attaching documents, booking an appointment and tracking the request.",
          },
          {
            lead: "The municipality.",
            text: "Arnona (municipal tax), certificates, calls to the city hotline and requests still waiting for an answer.",
          },
          {
            lead: "The Licensing Office and the Population Authority.",
            text: "Driving licence renewal, vehicle licensing and a passport renewal appointment, with a reminder before anything expires.",
          },
          {
            lead: "Banks, health funds and insurers.",
            text: "They are not government offices, but the work is the same: forms, documents and a lot of waiting.",
          },
        ],
      },
      {
        title: "What moves to us, and what stays with you",
        paragraphs: [
          {
            lead: "Moves to us:",
            text: "Checking the requirements, filling in forms from your details, collecting documents, booking appointments, calls and requests, following up on each one, and a calendar of deadlines.",
          },
          {
            lead: "Stays with you:",
            text: "Signatures, personal identification in government systems, attending in person when required, and every decision. For example, whether to appeal or to pay in instalments.",
          },
          {
            lead: "Stays with your professional:",
            text: "Representation before the Tax Authority is the job of an accountant or tax adviser, and legal representation is the job of a lawyer. We make sure they get what they need from you. If you do not have one, we bring a few options and you choose.",
          },
        ],
      },
      {
        title: "How it works",
        items: [
          "A 20-minute intro call, no commitment.",
          "One list of everything open, including the small things.",
          "Your operations manager prepares the documents and contacts each office.",
          "You sign and decide when needed.",
          "When there is no answer, your operations manager asks again, until it is closed.",
          "Renewals and deadlines go into a calendar, with a reminder ahead of time.",
        ],
      },
      {
        title: "Who it is for",
        items: [
          "Executives and founders with no time to wait on hold during the day",
          "Self-employed people and small businesses whose paperwork slides to the end of the month",
          "Families where both parents work",
          "New immigrants and Israelis abroad who need the Hebrew side handled",
        ],
      },
      {
        title: "What it costs",
        paragraphs: [
          {
            text: "₪135 to ₪180 per hour excluding VAT, depending on the size of the monthly hour bank. Billing is by the minute of actual work, with a 15-minute minimum per task.",
          },
          {
            text: "The same hour bank also covers vendors, travel, the home and the business. The smallest package is 10 hours a month, and unused hours roll over to the next month as long as the plan renews.",
          },
        ],
        link: { label: "See the pricing page", href: "/pricing" },
      },
      {
        title: "When it is not the right fit",
        paragraphs: [
          {
            text: "If there is a disputed debt, an audit, a tax assessment or a legal proceeding, start with an accountant or a lawyer, not with us. And if you need only a single form, a monthly package is probably more than you need.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Who can deal with Israeli bureaucracy on my behalf?",
        a: "An operations service such as Ankora can manage the preparation, forms, appointments and follow-up. Representation before the Tax Authority is done by an accountant or tax adviser, and legal representation by a lawyer.",
      },
      {
        q: "Do you represent me before the Tax Authority?",
        a: "No. Representation and filing stay with your accountant or tax adviser. We take care of the documents, the coordination and the follow-up.",
      },
      {
        q: "Do I need to give you my government login?",
        a: "No. You do the personal identification yourself. We prepare everything in advance, so all that is left is to log in, check and approve.",
      },
      {
        q: "What if I have to go in person?",
        a: "Attending in person cannot be handed over. You arrive at a booked appointment, with all the documents, knowing what needs to happen.",
      },
      {
        q: "I do not speak Hebrew well. Can you still help?",
        a: "Yes. We deal with the offices in Hebrew and update you in English.",
      },
    ],
    related: [
      { label: "For the self-employed", href: "/solutions/founders" },
      { label: "What is Personal Operations Management", href: "/personal-operations-management" },
      { label: "Personal and business tasks for CEOs", href: "/executive-personal-and-business-operations" },
      { label: "Security", href: "/security" },
      { label: "Pricing", href: "/pricing" },
    ],
    serviceType: "Administrative support with government offices and authorities",
    enFallback: "/en/personal-operations-management",
    ctaTitle: "Something stuck at a government office?",
    ctaBody: "A 20-minute intro call, no commitment.",
    cta: "Book an intro call",
  },
};
