import Link from "next/link";
import type { Locale } from "@/content";
import { PAGE_PROOF, type ProofCopy, type ProofPlacement } from "@/content/customer-stories/proof";
import { storiesUi } from "@/content/customer-stories/ui";
import { ProofPerson } from "@/components/sections/ProofPerson";
import { MonoLabel } from "@/components/ui/MonoLabel";
import { getStoryBySlug } from "@/lib/customer-stories";
import { withLocale } from "@/lib/nav";
import { cn } from "@/lib/utils";

/**
 * One customer quote inside a page, answering the question that page raises. Which quote
 * goes where is content/customer-stories/proof.ts.
 *
 * Renders on the server and is handed to client pages as a node, so the stories never
 * reach the browser bundle. Renders nothing when the story is not published.
 */
export function ProofQuote({
  locale,
  placement,
  className,
}: {
  locale: Locale;
  placement: ProofPlacement;
  className?: string;
}) {
  const proof = PAGE_PROOF[placement];
  const story = getStoryBySlug(locale, proof.slug);
  if (!story) return null;
  const { quote, figure }: ProofCopy = proof[locale];

  return (
    <figure
      className={cn(
        "grid items-center gap-x-12 gap-y-6 border-s border-[#B08D57] ps-[clamp(20px,3vw,40px)]",
        figure && "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]",
        className
      )}
    >
      {figure && (
        <p>
          <span className="block text-[clamp(2rem,3.2vw,2.9rem)] font-extralight leading-none tabular-nums text-gold">
            {figure.value}
          </span>
          <span className="mt-3 block max-w-[28ch] font-assistant text-[15px] leading-[1.6] text-muted">
            {figure.label}
          </span>
        </p>
      )}
      <div className="max-w-[72ch]">
        <blockquote className="text-pretty text-[clamp(1.15rem,1.6vw,1.4rem)] font-light leading-[1.6] text-cream">
          {quote}
        </blockquote>
        <figcaption className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <ProofPerson story={story} size={48} />
          <Link
            href={withLocale(locale, `/customer-stories/${story.slug}`)}
            className="inline-flex min-h-[44px] items-center text-gold transition-colors hover:text-gold-light"
          >
            <MonoLabel size={12}>
              {storiesUi(locale).readStory} <span aria-hidden>{locale === "he" ? "←" : "→"}</span>
            </MonoLabel>
          </Link>
        </figcaption>
      </div>
    </figure>
  );
}
