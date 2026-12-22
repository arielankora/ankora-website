import Link from "next/link";
import type { Locale } from "@/content";
import { STRIP_SLUGS } from "@/content/customer-stories/proof";
import { storiesUi } from "@/content/customer-stories/ui";
import { ProofPortrait } from "@/components/sections/ProofPerson";
import { Iso } from "@/components/ui/Ltr";
import { getStoryBySlug } from "@/lib/customer-stories";
import { withLocale } from "@/lib/nav";

/**
 * Names and faces under the home page button: who already hands responsibility over.
 * Names rather than a count, because a small number argues against itself.
 */
export function CustomerStrip({ locale }: { locale: Locale }) {
  const stories = STRIP_SLUGS.flatMap((slug) => getStoryBySlug(locale, slug) ?? []);
  if (stories.length === 0) return null;

  return (
    <div className="mt-12 border-t border-[rgba(243,234,219,0.12)] pt-7">
      <p className="font-assistant text-[15px] font-light text-muted">{storiesUi(locale).stripLead}</p>
      <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
        {stories.map((story) => (
          <li key={story.slug}>
            <Link
              href={withLocale(locale, `/customer-stories/${story.slug}`)}
              className="group flex min-h-[44px] items-center gap-3"
            >
              <ProofPortrait story={story} size={44} />
              <span>
                <span className="block text-[15px] leading-tight text-cream transition-colors group-hover:text-gold">
                  <Iso>{story.customerName}</Iso>
                </span>
                <span className="mt-1 block font-assistant text-sm leading-tight text-muted">
                  <Iso>{story.customerCompany}</Iso>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
