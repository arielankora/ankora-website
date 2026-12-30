import { keywordPagesHe } from "@/content/keyword-pages/he";
import { keywordPagesEn } from "@/content/keyword-pages/en";

/**
 * Where the language toggle sends a reader of a Hebrew-only search-term page: the
 * English page /en/<slug> would redirect to. A slug with an English version is left
 * out, so the toggle swaps the locale and lands on the page's own translation.
 */
export const keywordTogglePairs: Record<string, string> = Object.fromEntries(
  Object.values(keywordPagesHe)
    .filter((p) => !keywordPagesEn[p.slug])
    .map((p) => [`he/${p.slug}`, p.enFallback])
);
