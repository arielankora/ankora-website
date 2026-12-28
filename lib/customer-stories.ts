import type { Locale } from "@/content";
import he from "@/content/customer-stories/he";
import en from "@/content/customer-stories/en";
import type { CustomerStory, RelatedSolution } from "@/content/customer-stories/types";

/**
 * Read access to the story corpus. Pure data - no filesystem, no server-only import -
 * so the hub, the story page, the sitemap and the cross-page proof blocks all read the
 * same list, and a story added to one locale file appears everywhere at once.
 */
const BY_LOCALE: Record<Locale, CustomerStory[]> = { he, en };

/**
 * Display order, by hand: how well a story makes the case for the core service, not
 * when it was uploaded. The first one is also the home page story. A slug missing here
 * is listed after these, newest first, so a new story still shows before it is placed.
 */
export const STORY_ORDER: string[] = ["nux", "grantor", "metisops", "rimed", "maya-akerman-sebbag", "gilad-komorov"];

/** Where one page's audience calls for a different lead than STORY_ORDER. Listed slugs
 *  come first; the rest follow in the usual order. */
const SOLUTION_LEADS: Partial<Record<RelatedSolution, string[]>> = {
  "/solutions/founders": ["grantor", "maya-akerman-sebbag"],
};

function rank(order: string[], slug: string): number {
  const i = order.indexOf(slug);
  return i === -1 ? order.length : i;
}

export function getAllStories(locale: Locale): CustomerStory[] {
  return (BY_LOCALE[locale] ?? [])
    .filter((s) => !s.draft)
    .slice()
    .sort(
      (a, b) =>
        rank(STORY_ORDER, a.slug) - rank(STORY_ORDER, b.slug) ||
        b.publishedDate.localeCompare(a.publishedDate)
    );
}

export function getStoryBySlug(locale: Locale, slug: string): CustomerStory | undefined {
  return getAllStories(locale).find((s) => s.slug === slug);
}

export function getAllStorySlugs(locale: Locale): string[] {
  return getAllStories(locale).map((s) => s.slug);
}

/**
 * The stories that are evidence for a given solution page, in display order. This is what
 * makes the cross-linking a network rather than a set of one-way links: a solution page
 * asks for its own evidence instead of hardcoding a slug, so publishing story #2 against
 * /solutions/founders puts it on that page with no edit there.
 */
export function getStoriesForSolution(
  locale: Locale,
  solution: RelatedSolution,
  limit = 2
): CustomerStory[] {
  const leads = SOLUTION_LEADS[solution] ?? [];
  return getAllStories(locale)
    .filter((s) => s.relatedSolutions?.includes(solution))
    .sort((a, b) => rank(leads, a.slug) - rank(leads, b.slug))
    .slice(0, limit);
}

/** The home page proof block, in display order. Chosen by hand: the first is set large. */
export const HOME_STORIES: string[] = ["nux", "grantor", "metisops", "maya-akerman-sebbag"];

/** Featured stories for the home page. */
export function getFeaturedStories(locale: Locale, limit = 1): CustomerStory[] {
  return HOME_STORIES.flatMap((slug) => getStoryBySlug(locale, slug) ?? []).slice(0, limit);
}

export type { CustomerStory };
