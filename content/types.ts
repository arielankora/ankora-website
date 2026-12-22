import type { PluralString } from "@/lib/plural";

export type Locale = "he" | "en";
export type { PluralString };

/**
 * The six operational domains, in the order the site presents them. Used by the
 * capabilities list on the home page and by the ROI calculator's hour rows, which
 * are deliberately the same six things.
 */
export type CapabilityId =
  | "business"
  | "vendors"
  | "personal"
  | "admin"
  | "travel"
  | "property";

/**
 * The four "who it's for" profiles, keyed rather than positional so the gravity matrix
 * cannot silently misalign with the segment content it is read against.
 */
export type ProfileId = "executives" | "founders" | "companies" | "familyOffice";

/** How much of a profile's operational weight a capability carries. */
export type GravityWeight = "lead" | "support" | "light";

export interface Dictionary {
  meta: {
    title: string;
    description: string;
    homeTitle: string;
    homeDescription: string;
    aboutTitle: string;
    aboutDescription: string;
  };
  nav: {
    /** The skip link, first in <body> on every page: keyboard users bypass the header. */
    skipToContent: string;
    home: string;
    solutions: string;
    howItWorks: string;
    technology: string;
    about: string;
    customerStories: string;
    pricing: string;
    roi: string;
    coverage: string;
    cta: string;
    personalOperationsManagement: string;
    personalAssistantForExecutives: string;
    ankoraVsPersonalAssistant: string;
    ankoraVsAiAssistants: string;
    relatedReading: string;
    blog: string;
    solutionsMenu: { label: string; blurb: string; href: string }[];
  };
  hero: {
    eyebrow: string;
    // Two lines, not one string: the spec styles them differently (line 1 #F8F4EC
    // weight 200, line 2 #B08D57 weight 300) and reveals them with a stagger, so the
    // split has to exist in the data rather than in a `\n` the component guesses at.
    titleLine1: string;
    titleLine2: string;
    sub: string;
    ctaPrimary: string;
    ctaSecondary: string;
    definitionPre: string;
    definitionLinked: string;
    definitionPost: string;
    // The three live panels under the hero. `businessTasks` and `personalTasks` are
    // two separate pools on purpose: the rotation is composed, always two business
    // items and one personal one, never a random draw from a single list.
    live: {
      nowLabel: string;
      closedLabel: string;
      closedSub: string;
      sparkLabel: string;
      orchLabel: string;
      orchRows: string[];
      businessTasks: { text: string; domain: string }[];
      personalTasks: { text: string; domain: string }[];
    };
  };
  // The four-cell stats strip under the hero.
  stats: { value: string; label: string }[];
  problem: { label: string; title: string; body: string };
  insight: { label: string; title: string; body: string };
  category: { label: string; title: string; body: string };
  howItWorks: {
    label: string;
    title: string;
    sub: string;
    steps: { title: string; body: string }[];
    // The home page's two-lane comparison ("one task, two routes"): the same task
    // with and without Ankora, with the five interruption ticks rendered on the
    // "without" lane only. The inner /how-it-works page uses `steps` and its own
    // sticky progress rail instead.
    railLabel: string;
    attentionLabel: string;
    laneWithout: string;
    laneWith: string;
    noteWithout: string;
    noteWith: string;
  };
  // The four-layer "brain" (intake, rules, triggers, execution), shared by the home
  // section and the technology page. The layer names carry no 01..04 index: the
  // arrows between them already say the order.
  brain: {
    label: string;
    title: string;
    sub: string;
    sourcesLabel: string;
    sources: string[];
    learning: string;
    columns: { input: string; does: string; output: string };
    layers: { name: string; verb: string; short: string; input: string; does: string; output: string }[];
    modesTitle: string;
    modes: { title: string; body: string }[];
    principle: string;
    moreLabel: string;
  };
  capabilities: {
    label: string;
    title: string;
    sub: string;
    // `key` is the Latin mono key (BUSINESS OPS, VENDORS, ...). It lives here rather
    // than in a parallel array in the component, which is how the previous version
    // drifted out of step with the item order. The 01..06 index is derived from
    // position at render time for the same reason -- it cannot go stale.
    //
    // `id` is the stable identifier the ROI calculator's hour rows reference. The
    // calculator measures the same six domains this list names, so its rows take
    // their labels from here rather than repeating them: renaming a capability
    // renames its ROI row, and the two can never describe different taxonomies.
    items: { id: CapabilityId; key: string; title: string; body: string }[];
  };
  humanAI: {
    label: string;
    title: string;
    body: string;
    humanTitle: string;
    human: string[];
    aiTitle: string;
    ai: string[];
  };
  industries: {
    label: string;
    title: string;
    // Card link label. It carries its own arrow glyph, which points in the reading
    // direction of its own language, so the component never has to flip it.
    itemCta: string;
    items: { title: string; body: string; href: string }[];
  };
  trust: {
    label: string;
    title: string;
    body: string;
    badges: string[];
  };
  faq: {
    label: string;
    title: string;
    items: { q: string; a: string }[];
  };
  finalCta: { title: string; body: string; cta: string };
  blog: {
    eyebrow: string;
    title: string;
    sub: string;
    emptyState: string;
    /** Shown when a category filter matches nothing, which is a different state from
     *  an empty blog and should not read like one. */
    emptyCategory: string;
    /** Counted, under the filters. */
    countLabel: PluralString;
    readMore: string;
    minRead: string;
    allCategories: string;
    relatedTitle: string;
    faqTitle: string;
    backToBlog: string;
    categories: Record<string, string>;
  };
  pages: PagesContent;
  footer: {
    tagline: string;
    rights: string;
    privacy: string;
    terms: string;
    security: string;
    serviceTerms: string;
    dpa: string;
  };
}

/** One clause of a legal document. */
export interface LegalSection {
  /** Explicit and shared between the locales, so /he/privacy#recording and
   *  /en/privacy#recording are the same clause. Anchors used to be positional
   *  (#section-4), which meant a clause inserted anywhere above silently retargeted
   *  every link below it, including links filed inside signed proposals. Ids are
   *  append-and-keep: never rename one that is in use. */
  id: string;
  title: string;
  /** One paragraph per entry. `**bold**` marks the lead-in of a clause. */
  body: string[];
  table?: { head: string[]; rows: string[][] };
}

export interface LegalDocument {
  title: string;
  /** The standfirst in the page hero: what this document covers and what it does not. */
  sub: string;
  sections: LegalSection[];
}

/**
 * The five documents share one shape and one renderer. `service` is the standing annex
 * the commercial proposal points at, and `dpa` is the processing addendum a business
 * client signs, so both need a public address even though neither is a website policy.
 */
export interface LegalContent {
  updated: string;
  /** ISO YYYY-MM behind `updated`, for the <time datetime> attribute. */
  updatedISO: string;
  contentsLabel: string;
  /** Accessible caption for the one table in these documents, the sub-processor list. */
  tableLabel: string;
  pages: Record<LegalPageKey, LegalDocument>;
}

export type LegalPageKey = "terms" | "privacy" | "service" | "dpa";

export interface SegmentContent {
  eyebrow: string;
  title: string;
  sub: string;
  /** <title> and search snippet (at most ~155 characters). */
  metaTitle: string;
  metaDescription: string;
  /** The "In short" paragraph: answers "what does Ankora do for this profile" in one
   *  self-contained passage, which is the part search engines and AI models quote. */
  directAnswer: string;
  /** Typical situations for the profile. Descriptions of the work, not client stories. */
  situations: { title: string; body: string }[];
  bullets: { title: string; body: string }[];
  afterMonth: string[];
  /** Also published as FAQPage structured data. */
  faq: { q: string; a: string }[];
  closing: string;
}

/**
 * The bridge paragraph at the top of a segment page, carrying two inline links --
 * one to the category explainer, one to the personal-assistant comparison. Stored in
 * fragments because the links sit mid-sentence and the word order differs between
 * Hebrew and English.
 */
export interface SegmentBridge {
  pre: string;
  categoryLink: string;
  mid: string;
  comparisonLink: string;
  post: string;
  moreLabel: string;
  inShortLabel: string;
  situationsTitle: string;
  takesTitle: string;
  afterMonthTitle: string;
  faqTitle: string;
}

/** A visible FAQ block on an inner page. The FAQPage JSON-LD for that page is
 *  built from these same items, so the schema can never drift from what is shown. */
export interface PageFaqBlock {
  label: string;
  title: string;
  items: { q: string; a: string }[];
}

export interface SimplePageContent {
  eyebrow: string;
  title: string;
  sub: string;
  blocks: { title: string; body: string }[];
}

export interface PagesContent {
  howItWorks: SimplePageContent & {
    vignette: {
      title: string;
      body: string;
      // The four tasks the paragraph names, laid out as one day. `time` is a mono
      // label (morning / midday / afternoon / evening), not a clock reading.
      items: { time: string; title: string; note: string }[];
    };
    faq: PageFaqBlock;
  };
  technology: SimplePageContent & {
    // Only this page overrides the shared closing CTA heading.
    ctaTitle: string;
    faq: PageFaqBlock;
  };
  about: SimplePageContent & {
    entityDefinition: string;
    /** The founders section; the people themselves come from lib/founders.ts. */
    foundersLabel: string;
    foundersTitle: string;
    foundersLinkLabel: string;
    memorialLabel: string;
    memorialTitle: string;
    memorialBody: string;
    memorialLinkLabel: string;
    principlesLabel: string;
    principles: { title: string; body: string }[];
  };
  solutionsIndex: {
    eyebrow: string;
    title: string;
    sub: string;
    /** Eyebrow above the four profile rows. */
    profilesLabel: string;
    /** Mono label above each row's three focus areas. */
    focusLabel: string;
    /**
     * The closing argument: the profile changes, the operating layer does not. It is
     * what makes this an index worth reading rather than four links -- the four
     * profile pages cannot make this point, because each of them only sees one.
     */
    constantLabel: string;
    constantTitle: string;
    constantBody: string;
    /**
     * The 6 x 4 weighting behind the closing section: capabilities against profiles,
     * three states. It is what makes that section argue its own headline -- the centre
     * of gravity moves, the layer does not -- instead of repeating six titles the
     * visitor has already read twice.
     *
     * Keyed both ways rather than the positional `[4][6]` the handoff proposed: an
     * array of arrays is correct only as long as two orders stay in step, and the
     * capability order has already changed once (C01).
     */
    gravity: {
      /** Column head over the capability labels. */
      capabilityLabel: string;
      /** Read out per cell and shown in the legend -- the states are not colour-only. */
      legend: Record<GravityWeight, string>;
      weights: Record<ProfileId, Record<CapabilityId, GravityWeight>>;
    };
    /** One line under the closing section, pointing undecided readers at the ROI page. */
    undecided: { label: string; link: string };
  };
  roi: {
    eyebrow: string;
    title: string;
    sub: string;
    personaPrompt: string;
    // Heading above the six hour rows.
    hoursPrompt: string;
    hoursUnitLabel: string;
    hoursTotalLabel: string;
    rateNote: string;
    nonProductiveLabel: string;
    nonProductiveHint: string;
    nonProductiveDefault: number;
    // One row per capability, in capability order. Only the hint lives here -- the
    // row's label comes from `capabilities.items`, so the calculator and the
    // capabilities list can never drift into describing different domains.
    hourNotes: Record<CapabilityId, string>;
    personas: {
      key: "executives" | "founders" | "companies" | "familyOffice";
      // Starting hours per domain. Shared rows, per-persona weights: a growing
      // company and a family office run very different operations, and flattening
      // them to one profile was the thing worth avoiding when the calculator moved
      // from four bespoke questionnaires to one shared set (Ariel's decision, C02).
      hours: Record<CapabilityId, number>;
      rateLabel: string;
      rateHint: string;
      rateDefault: number;
    }[];
    results: {
      title: string;
      hoursFreedLabel: string;
      valueFreedLabel: string;
      valueFreedHint: string;
      costLabel: string;
      costHint: string;
      netValueLabel: string;
      multipleLabel: string;
      multipleSuffix: string;
      ctaBody: string;
      cta: string;
      footnote: string;
    };
    hiddenCost: {
      label: string;
      title: string;
      body: string;
      items: { title: string; body: string }[];
    };
    /** Visible on the page and published as FAQPage (roi/page.tsx). Every answer
     *  restates the calculator's own footnote and hints or the pricing FAQ: no
     *  number or claim that is not already on the site. */
    faq: PageFaqBlock;
  };
  pricing: {
    eyebrow: string;
    title: string;
    sub: string;
    billing: {
      label: string;
      title: string;
      body: string;
      points: { title: string; body: string }[];
    };
    costCompare: {
      label: string;
      title: string;
      body: string;
      inHouseTitle: string;
      ankoraTitle: string;
      // Two dimensions rather than two flat lists: the old shape put six in-house
      // costs beside three Ankora lines and left the reader to work out which
      // answered which. Each row now asks one question of both columns.
      rows: { dimension: string; inHouse: string[]; ankora: string[] }[];
    };
    hourBank: {
      label: string;
      title: string;
      body: string;
      points: { title: string; body: string }[];
    };
    tiers: {
      label: string;
      title: string;
      sub: string;
      // Shown under each package's rate; {pct} is its saving per hour against the
      // first package. The first package has no saving and shows no line.
      savings: string;
      // hoursPerMonth and hourlyRate are the numbers behind `hours` and `rate`,
      // used for the Offer JSON-LD on the pricing page. `hours` is a range, so
      // hoursPerMonth is its lower bound and the Offer price is a "from" price.
      items: {
        name: string;
        hours: string;
        rate: string;
        hoursPerMonth: number;
        hourlyRate: number;
        blurb: string;
        highlighted: boolean;
      }[];
      footnote: string;
    };
    // secondaryCta: optional /he addition -- links to the ROI calculator alongside
    // the existing contact CTA, since the ROI page answers the closing question
    // ("how much time does this actually save?") directly. Optional so /en (unchanged
    // this round) doesn't need it.
    closing: { title: string; body: string; cta: string; secondaryCta?: string };
    faq: PageFaqBlock;
  };
  contact: {
    eyebrow: string;
    title: string;
    sub: string;
    /** "What happens next": three short steps beside the form. */
    steps: { title: string; body: string }[];
    /** The person the visitor will speak to. One name, because it is a promise. */
    hostName: string;
    hostRole: string;
    /** The form is step 1 of 2, the calendar step 2: the meeting is the
     *  next step, not an option offered after a thank-you. */
    stepDetails: string;
    stepBooking: string;
    nameLabel: string;
    emailLabel: string;
    phoneLabel: string;
    /** The topics come from home.capabilities (same six, same order); this is only the question. */
    areasLabel: string;
    messageLabel: string;
    submit: string;
    privacy: string;
    privacyLink: string;
    whatsappPrompt: string;
    whatsappLink: string;
    bookingTitle: string;
    bookingSub: string;
    bookingFallback: string;
    errorMessage: string;
    /** Field errors, shown only after the visitor has left the field (or tried to
     *  send) and it is still invalid. `errorPrefix` is the icon's text alternative. */
    errorPrefix: string;
    nameError: string;
    emailError: string;
  };
  legal: LegalContent;
  segmentBridge: SegmentBridge;
  segments: {
    executives: SegmentContent;
    founders: SegmentContent;
    companies: SegmentContent;
    familyOffice: SegmentContent;
  };
  coverage: {
    eyebrow: string;
    title: string;
    sub: string;
    intro: string;
    searchPlaceholder: string;
    // Short label shown in place of the counter when nothing matches. The long
    // "no results, try another word" sentence it replaces is superseded by the
    // empty-state block below, which says the same thing and offers a way forward.
    noResultsLabel: string;
    // /he redesign new UI chrome (design_handoff_ankora_redesign/README.md, "10. Coverage"):
    // the live "N domains / M services" counter labels and the empty-state CTA button.
    // Optional so /en (unchanged design, no counter/CTA button in that layout) doesn't need them.
    areaCountLabel: string;
    serviceCountLabel: string;
    emptyStateCta: string;
    clearSearch: string;
    // Shown when a search matches nothing. `emptyStateTitle` takes the query, so it
    // carries a single {query} placeholder rather than being assembled from
    // fragments in the component -- Hebrew and English put the quoted term in
    // different places.
    emptyStateTitle: string;
    emptyStateBody: string;
    categories: {
      name: string;
      description: string;
      services: { name: string; description: string }[];
    }[];
  };
  /**
   * Chrome shared by the three long-form SEO pages: the contents rail, the comparison
   * tables and the hero meta line. One copy, because three pages each carrying their
   * own "on this page" string is three chances for them to drift.
   */
  seo: {
    /** "In short" over the summary panel. POM already had its own `directAnswerLabel`
     *  with the same word; this is the shared one for the pages that did not. */
    summaryLabel: string;
    navLabel: string;
    /** Counted, so a page that gains a section does not still read "10 chapters" at nine. */
    navCount: PluralString;
    /** Header over the comparison table's criterion column. */
    criterionLabel: string;
    updated: string;
    /** ISO YYYY-MM, for the <time datetime> attribute. */
    updatedISO: string;
    /** Computed from the dictionary, never authored -- see lib/reading.ts. */
    readingMinutes: PluralString;
  };
  personalOperationsManagement: {
    eyebrow: string;
    title: string;
    sub: string;
    directAnswerLabel: string;
    directAnswer: string;
    /** Search snippet, at most ~155 characters. directAnswer stays the long "In short" answer in the page body. */
    metaDescription?: string;
    problem: {
      title: string;
      intro: string;
      items: string[];
      closing: string;
    };
    whatManagerDoes: {
      title: string;
      body: string;
      examples: { title: string; body: string }[];
    };
    comparisonPA: {
      title: string;
      intro: string;
      columnA: string;
      columnB: string;
      rows: { dimension: string; a: string; b: string }[];
    };
    comparisonConcierge: {
      title: string;
      intro: string;
      columnA: string;
      columnB: string;
      rows: { dimension: string; a: string; b: string }[];
    };
    humanAI: {
      title: string;
      body: string;
      points: { title: string; body: string }[];
    };
    whoFor: {
      title: string;
      items: string[];
    };
    examples: {
      title: string;
      items: { scenario: string; shallow: string; deep: string }[];
    };
    notRightFit: {
      title: string;
      body: string;
      items: string[];
    };
    faq: { q: string; a: string }[];
    ctaTitle: string;
    ctaBody: string;
    cta: string;
  };
  personalAssistantForExecutives: {
    eyebrow: string;
    title: string;
    sub: string;
    directAnswer: string;
    /** Search snippet, at most ~155 characters. directAnswer stays the long "In short" answer in the page body. */
    metaDescription?: string;
    /** <title> when it should differ from the eyebrow. */
    metaTitle?: string;
    expectations: { title: string; items: string[] };
    whenPARight: { title: string; body: string };
    wherePAFalls: { title: string; body: string; items: string[] };
    ankoraModel: { title: string; body: string; points: { title: string; body: string }[] };
    /** What a full-time assistant costs against Ankora. Hebrew only for now. */
    cost?: { title: string; body: string };
    /** The part-time answer. Hebrew only for now. */
    partTime?: { title: string; body: string };
    whenFullTimePA: { title: string; body: string; items: string[] };
    faq: { q: string; a: string }[];
    ctaTitle: string;
    ctaBody: string;
    cta: string;
  };
  ankoraVsPersonalAssistant: {
    eyebrow: string;
    title: string;
    sub: string;
    directAnswer: string;
    /** Search snippet, at most ~155 characters. directAnswer stays the long "In short" answer in the page body. */
    metaDescription?: string;
    /** Heading over section 01, which is the table. The page had no heading for it,
     *  because the previous design opened straight into the table with no section
     *  structure at all. */
    tableTitle: string;
    columnA: string;
    columnB: string;
    table: { dimension: string; a: string; b: string }[];
    /** Source line shown under the comparison table. */
    tableSource: string;
    choosePA: { title: string; items: string[] };
    chooseAnkora: { title: string; items: string[] };
    whereAnkoraFits: { title: string; body: string };
    faq: { q: string; a: string }[];
    ctaTitle: string;
    ctaBody: string;
    cta: string;
  };
  ankoraVsAiAssistants: {
    eyebrow: string;
    title: string;
    sub: string;
    directAnswer: string;
    /** Search snippet, at most ~155 characters. directAnswer stays the long "In short" answer in the page body. */
    metaDescription?: string;
    /** Section 01 concedes the category's strengths before the page argues anything.
     *  It is first because a visitor who has used one of these tools abandons a page
     *  that opens by telling them the thing they liked does not work. */
    whatAiDoesWell: { title: string; body: string[] };
    /** Named products, sorted into the three categories a visitor conflates. The names
     *  live here and in the FAQ, never in the table headers: a column titled after a
     *  company ages the moment that company ships something. */
    landscape: { title: string; intro: string; items: { title: string; body: string }[] };
    tableTitle: string;
    columnA: string;
    columnB: string;
    table: { dimension: string; a: string; b: string }[];
    gaps: { title: string; items: { title: string; body: string }[] };
    sameLayer: { title: string; body: string[] };
    /** The only section that links out of the page, and it links to our own contract.
     *  Split the way the hero definition is split, because the link sits mid-sentence
     *  and `Prose` renders a single paragraph. */
    accountability: {
      title: string;
      body: string[];
      linkPre: string;
      linkLabel: string;
      linkPost: string;
    };
    chooseTool: { title: string; items: string[] };
    chooseAnkora: { title: string; items: string[] };
    faq: { q: string; a: string }[];
    ctaTitle: string;
    ctaBody: string;
    cta: string;
  };
}
