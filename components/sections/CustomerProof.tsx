import Link from "next/link";
import type { Locale } from "@/content";
import { STORY_PROOF } from "@/content/customer-stories/proof";
import type { CustomerStory } from "@/content/customer-stories/types";
import { storiesUi } from "@/content/customer-stories/ui";
import { withLocale } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { SectionShell } from "@/components/ui/SectionShell";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { MonoLabel } from "@/components/ui/MonoLabel";
import { ProofPerson } from "@/components/sections/ProofPerson";
import { Reveal } from "@/components/motion/Reveal";

/**
 * The reusable customer-evidence block: the home page, the Personal Operations Management
 * page, the AI comparison and the solution pages all render this one component.
 *
 * It takes the stories it is given rather than naming one. The first is set large, up to
 * two more stand beside it, and a fourth runs the full width under them. Each speaks through its approved quote and result
 * (content/customer-stories/proof.ts); a story with no quote there shows its headline and
 * summary instead, never as a quotation.
 *
 * Renders nothing at all when there is no evidence for the context. A proof block with
 * a placeholder in it is worse than no proof block.
 */
export function CustomerProof({
  locale,
  stories,
  heading,
  divider = true,
}: {
  locale: Locale;
  stories: CustomerStory[];
  heading?: string;
  divider?: boolean;
}) {
  if (stories.length === 0) return null;
  const ui = storiesUi(locale);
  const arrow = <span aria-hidden>{locale === "he" ? "←" : "→"}</span>;
  const [lead, ...others] = stories.slice(0, 4);
  const rest = others.slice(0, 2);
  const wide = others[2];

  const card = (story: CustomerStory, large: boolean) => {
    const copy = STORY_PROOF[story.slug]?.[locale];
    const words = large
      ? "text-pretty text-[clamp(1.4rem,2.5vw,2.25rem)] font-extralight leading-[1.42] tracking-[-0.01em] text-cream"
      : "font-assistant text-[17px] font-light leading-[1.7] text-body";
    return (
      <figure
        key={story.slug}
        className={cn(
          "flex h-full flex-col justify-between outline outline-1",
          large
            ? "gap-9 bg-[rgba(243,234,219,0.04)] p-[clamp(24px,3.6vw,52px)] outline-[rgba(248,244,236,0.18)]"
            : "gap-6 p-[clamp(22px,2.4vw,34px)] outline-[rgba(243,234,219,0.11)]"
        )}
      >
        <div>
          {copy?.figure && (
            <p className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-[clamp(2rem,3vw,2.8rem)] font-extralight leading-none tabular-nums text-gold">
                {copy.figure.value}
              </span>
              <span className="font-assistant text-[15px] text-muted">{copy.figure.label}</span>
            </p>
          )}
          {copy ? (
            <blockquote className={words}>{copy.quote}</blockquote>
          ) : (
            <>
              <p className="text-[1.25rem] font-light leading-[1.35] text-cream">{story.headline}</p>
              <p className="mt-3 font-assistant text-[17px] font-light leading-[1.7] text-body">{story.summary}</p>
            </>
          )}
        </div>
        <figcaption className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <ProofPerson story={story} size={large ? 64 : 44} className="min-w-0 flex-1 basis-[190px]" />
          <Link
            href={withLocale(locale, `/customer-stories/${story.slug}`)}
            className="inline-flex min-h-[44px] items-center text-gold transition-colors hover:text-gold-light"
          >
            <MonoLabel size={12}>
              {ui.readStory} {arrow}
            </MonoLabel>
          </Link>
        </figcaption>
      </figure>
    );
  };

  return (
    <SectionShell divider={divider}>
      <Reveal>
        <Eyebrow>{heading ?? ui.proofHeading}</Eyebrow>
      </Reveal>

      <Reveal
        delay={0.08}
        className={cn("mt-8 grid gap-px", rest.length > 0 && "lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]")}
      >
        {card(lead, true)}
        {rest.length > 0 && (
          <div className={cn("grid gap-px", rest.length > 1 && "sm:grid-cols-2 lg:grid-cols-1")}>
            {rest.map((story) => card(story, false))}
          </div>
        )}
        {wide && <div className="lg:col-span-2">{card(wide, false)}</div>}
      </Reveal>

      <Link
        href={withLocale(locale, "/customer-stories")}
        className="mt-5 inline-flex min-h-[44px] items-center text-muted transition-colors hover:text-gold"
      >
        <MonoLabel size={12}>
          {ui.proofCta} {arrow}
        </MonoLabel>
      </Link>
    </SectionShell>
  );
}
