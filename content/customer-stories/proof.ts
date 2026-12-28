import type { Locale } from "@/content";

/**
 * Which customer voice appears on which page.
 *
 * The rule: a quote answers the question its page raises (is it worth it, will things
 * slip, how much is left for me). A page with no story that fits it gets nothing here;
 * a business quote on a household page is worse than an empty space.
 *
 * Nothing in this file is new copy in a customer's name. `quote` is copied word for word
 * from a quote inside the published story, and `figure` is backed by `evidence`, copied
 * word for word from the same story. tests/unit/customer-proof.test.ts fails when either
 * stops matching, so an edit to a story cannot leave an old version of it on a page.
 */
export interface ProofCopy {
  quote: string;
  /** A result, set large. Only with `evidence` behind it. */
  figure?: { value: string; label: string; evidence: string };
}

export type Localized<T> = Record<Locale, T>;

/** The voice each story uses in the proof blocks (home page, solution pages). A story
 *  missing here still shows there, by its own headline and summary. */
export const STORY_PROOF: Record<string, Localized<ProofCopy>> = {
  nux: {
    he: {
      quote:
        "אני לא מעביר להם משימות, אני מעביר להם נושאים. הם לוקחים אחריות מלאה על נושא, יודעים לפתח אותו, לוודא שהוא מבוצע, ולעדכן אותי בכל צומת החלטה שנדרשת.",
      figure: {
        value: "15%",
        label: "קיבולת נוספת לכל מנהל, בממוצע",
        evidence: "בממוצע עוד 15% קיבולת נוספת לכל מנהל",
      },
    },
    en: {
      quote:
        "I don't hand them tasks, I hand them topics. They take full ownership of a topic, know how to develop it, make sure it gets done, and update me at every decision point that comes up.",
      figure: {
        value: "15%",
        label: "more capacity for every manager, on average",
        evidence: "On average 15% more capacity for every manager",
      },
    },
  },
  grantor: {
    he: { quote: "אני מגדיר משימה, ואני יודע שהיא לא בורחת. היא לא נעלמת." },
    en: { quote: "I set a task, and I know it won't get away. It doesn't disappear." },
  },
  metisops: {
    he: {
      quote: "בלי אנקורה זה היה עוד פרויקט מאוד חשוב שאף פעם לא קורה, כי אין זמן בשבילו.",
      figure: {
        value: "26",
        label: "פגישות שנקבעו בשלושה שבועות",
        evidence: "118 פניות מותאמות, 49% מענה ו-26 פגישות בשלושה שבועות",
      },
    },
    en: {
      quote:
        "Without Ankora, this would have been one more very important project that never happens, because there is no time for it.",
      figure: {
        value: "26",
        label: "meetings booked in three weeks",
        evidence: "118 tailored outreach messages, a 49% reply rate and 26 meetings in three weeks",
      },
    },
  },
  rimed: {
    he: {
      quote:
        "אם מנכ״ל חבר היה שואל אותי, הייתי אומר לו שאנקורה היא הבק אופיס שפותר לי את הדברים שחייבים לקרות בעסק, ושלי פשוט אין זמן בשבילם.",
    },
    en: {
      quote:
        "If a fellow CEO asked me, I would tell him that Ankora is the back office that solves the things that have to happen in the business, and that I simply have no time for.",
    },
  },
  "maya-akerman-sebbag": {
    he: {
      quote:
        "זה לא רק שמישהו יבצע עבורך משימה. זה שמישהו ייקח עליה אחריות, יכיר את העסק שלך, יבין מה חשוב לך וידאג שהדברים יקרו. עד הסוף.",
    },
    en: {
      quote:
        "It's not just that someone will carry out a task for you. It's that someone will take responsibility for it, know your business, understand what matters to you and make sure things happen. All the way to the end.",
    },
  },
};

/** The faces under the home page button. Every one of them runs a company, which is what
 *  the line above them says; order follows STORY_ORDER. */
export const STRIP_SLUGS = ["nux", "grantor", "metisops", "rimed", "maya-akerman-sebbag"];

const THREE_ATTEMPTS: { slug: string } & Localized<ProofCopy> = {
  slug: "grantor",
  he: {
    ...STORY_PROOF.grantor.he,
    figure: {
      value: "3",
      label: "ניסיונות עם אנשים שונים לפני אנקורה, שלא החזיקו",
      evidence: "שלושה ניסיונות עם אנשים שונים, שלא החזיקו",
    },
  },
  en: {
    ...STORY_PROOF.grantor.en,
    figure: {
      value: "3",
      label: "attempts with different people before Ankora that did not last",
      evidence: "Three attempts with different people that did not last",
    },
  },
};

const CAPACITY_QUOTE: Localized<string> = {
  he: "החיסכון של הצוות על עבודת תפעול והשלמת ניירת מוסיף לנו בממוצע עוד 15% קיבולת לכל מנהל בארגון, מה שמאפשר לנו לקדם בצורה מהירה יותר את החברה והמוצר.",
  en: "The time the team saves on operations work and paperwork adds on average 15% more capacity for every manager in the organization, which lets us move the company and the product forward faster.",
};

/** One quote for one page. */
export const PAGE_PROOF = {
  // Is it worth the money?
  cost: {
    slug: "nux",
    he: {
      quote: CAPACITY_QUOTE.he,
      figure: {
        value: "30% עד 50%",
        label: "פחות מעלות של גיוס פנימי, לפי אורן",
        evidence: "לפי אורן, העלות יוצאת נמוכה ב-30% עד 50% מגיוס פנימי של איש תפעול",
      },
    },
    en: {
      quote: CAPACITY_QUOTE.en,
      figure: {
        value: "30% to 50%",
        label: "lower cost than an in-house hire, according to Oren",
        evidence:
          "according to Oren, the cost comes out 30% to 50% lower than hiring an in-house operations person",
      },
    },
  },
  // How much of it is still on me?
  ownership: {
    slug: "nux",
    he: { quote: STORY_PROOF.nux.he.quote },
    en: { quote: STORY_PROOF.nux.en.quote },
  },
  // Why not simply hire someone?
  alternatives: THREE_ATTEMPTS,
  // Can I count on them?
  trust: { slug: "grantor", ...STORY_PROOF.grantor },
  // Who are they for someone like me?
  peer: { slug: "rimed", ...STORY_PROOF.rimed },
  // Is my kind of thing something they do?
  breadth: {
    slug: "nux",
    he: {
      quote:
        "דבר נוסף שהפתיע אותי זו שאלה שאנקורה שאלו אותי: אורן, מה מטריד אותך? מה יושב לך מאחורה של הראש השבוע? ואז אני חולק נושאים שלא חשבתי שאנקורה יכולה לעזור לי בהם, ולגבי חלק גדול מהם גיליתי שהיא יודעת לעזור. זה מוריד את העומס המנטלי שנמצא על כל יזם ומנכ״ל.",
    },
    en: {
      quote:
        "Another thing that surprised me is a question Ankora asked me: Oren, what's bothering you? What's sitting in the back of your mind this week? Then I share topics I didn't think Ankora could help me with, and for a large part of them I found that it can. That takes away the mental load every founder and CEO carries.",
    },
  },
  outreach: { slug: "metisops", ...STORY_PROOF.metisops },
  travel: {
    slug: "rimed",
    he: {
      quote:
        "לקראת הנסיעה האחרונה לניו יורק אנקורה עזרה בתיאום פגישות עם לקוחות ובסידורי הנסיעה, כמו מלונות. זה מאוד הקל עליי, ויכולתי להתרכז בתכנון הנסיעה עצמה.",
    },
    en: {
      quote:
        "Ahead of my last trip to New York, Ankora helped coordinate customer meetings and the travel arrangements, such as hotels. It made things much easier for me, and I could focus on planning the trip itself.",
    },
  },
  invoices: {
    slug: "nux",
    he: { quote: "מבעיה או עונש שקורה פעם ברבעון, זה הפך להיות הפתעה טובה של החזרי מע״מ בצורה שוטפת." },
    en: {
      quote:
        "What used to be a problem, or a penalty, once a quarter has become a nice surprise of ongoing VAT refunds.",
    },
  },
  // Is it only a secretary who books meetings?
  scope: {
    slug: "maya-akerman-sebbag",
    he: { quote: "הם לא סתם מתאמים פגישות, הם לוקחים את כל הנקודות הקטנות (והגדולות אם צריך..) ופשוט סוגרים הכל!" },
    en: {
      quote:
        "They don't just coordinate meetings, they take all the small points (and the big ones if needed..) and simply close everything!",
    },
  },
  // Will it leave my head?
  headspace: {
    slug: "maya-akerman-sebbag",
    he: { quote: "יש אנשים שפשוט יודעים להוריד ממך דברים מהראש. ויש כאלה שעושים את זה ממש טוב." },
    en: {
      quote:
        "Some people simply know how to take things off your mind. And some of them do it really well.",
    },
  },
} satisfies Record<string, { slug: string } & Localized<ProofCopy>>;

export type ProofPlacement = keyof typeof PAGE_PROOF;

/** Hebrew search-term pages. household-management and dealing-with-authorities are
 *  missing on purpose: no published story is about a home or a government office yet. */
export const KEYWORD_PAGE_PROOF: Record<string, ProofPlacement> = {
  "personal-secretary": "alternatives",
  "virtual-secretary": "scope",
  "executive-personal-and-business-operations": "peer",
};

/** Posts whose subject a customer has spoken about, by post slug (both languages). */
export const POST_PROOF: Record<string, ProofPlacement> = {
  "cold-email-micro-campaigns": "outreach",
  "is-cold-email-dead-micro-campaigns": "outreach",
  "executive-operations-alternatives-israel": "alternatives",
  "personal-operations-alternatives-israel": "alternatives",
  "mental-load-for-founders": "breadth",
  "what-is-mental-load-for-founders": "breadth",
  "business-travel-planning": "travel",
  "business-travel-starts-long-before-you-board-the-plane": "travel",
  "self-employed-invoices-accountant-documents": "invoices",
  "day-in-the-life-operations-manager": "scope",
  "we-need-ankora": "headspace",
  "even-we-need-ankora": "headspace",
};
