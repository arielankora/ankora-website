"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Locale } from "@/content";
import { cn } from "@/lib/utils";

const LABELS: Record<Locale, string> = { he: "עברית", en: "EN" };
const LOCALES: Locale[] = ["he", "en"];

/**
 * Both languages, shown side by side in one bordered group, with the current one
 * filled gold. Radius 0, 38px tall.
 *
 * It used to be a single rounded pill naming only the other language, which meant the
 * control said "EN" while you were reading Hebrew and gave no indication of which
 * language you were currently in.
 *
 * The current locale renders as a span rather than a link — there is nowhere for it to
 * go, and a link to the page you are already on is noise for anyone tabbing through.
 */
export function LanguageToggle({
  locale,
  blogPairs = {},
  pagePairs = {},
}: {
  locale: Locale;
  /** "locale/slug" to the other language's slug, from getBlogTranslationPairs(). */
  blogPairs?: Record<string, string>;
  /**
   * "locale/path" to the other language's full href, for pages that exist in one
   * language only (the Hebrew-only search-term pages). Without it the toggle
   * swapped the locale segment and linked /en/<slug>, which only redirects, and
   * Google reported every such link under "Page with redirect" (GSC, 10.12.2026).
   */
  pagePairs?: Record<string, string>;
}) {
  const pathname = usePathname();
  const segments = pathname.split("/").slice(2); // drop the leading "" and the current locale
  const rest = segments.join("/");

  function hrefFor(target: Locale) {
    if (segments[0] === "blog" && segments[1]) {
      // Blog article: slugs are chosen independently per locale and do not generally
      // match across /he and /en, so naively swapping the locale segment can point
      // at a slug that doesn't exist in the other language (docs/adr/0002). Use the
      // pairs the posts declare (translationOf, read on the server), and fall back
      // to the blog index (always a valid page) rather than a guessed URL.
      const translatedSlug = blogPairs[`${locale}/${segments[1]}`] ?? null;
      return translatedSlug ? `/${target}/blog/${translatedSlug}` : `/${target}/blog`;
    }
    const paired = pagePairs[`${locale}/${rest}`];
    if (paired) return paired;
    return `/${target}${rest ? `/${rest}` : ""}`;
  }

  return (
    <div
      role="group"
      aria-label="Language"
      className="flex h-[38px] flex-none border border-[rgba(243,234,219,0.22)]"
    >
      {LOCALES.map((target) => {
        const current = target === locale;
        // Tracking is a property of the STRING, not of the page - the same rule
        // MonoLabel encodes. This control is the one place where both scripts sit
        // side by side in one component, so it cannot be resolved by an `rtl:`
        // variant: "עברית" is Hebrew on the English page too, and letter-spacing
        // it pulls the letters apart there exactly as it does on /he. Keyed off
        // the label's own language instead.
        const className = cn(
          "flex items-center px-3.5 font-assistant text-[13px] font-semibold transition-colors duration-[250ms]",
          target === "he" ? "tracking-normal" : "tracking-[0.08em]",
          current ? "bg-gold text-navy" : "text-muted hover:text-gold"
        );
        return current ? (
          <span key={target} aria-current="true" className={className}>
            {LABELS[target]}
          </span>
        ) : (
          <Link key={target} href={hrefFor(target)} hrefLang={target} className={className}>
            {LABELS[target]}
          </Link>
        );
      })}
    </div>
  );
}
