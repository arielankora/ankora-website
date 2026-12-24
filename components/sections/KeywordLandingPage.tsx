import { Fragment } from "react";
import { ProofQuote } from "@/components/sections/ProofQuote";
import { KEYWORD_PAGE_PROOF } from "@/content/customer-stories/proof";
import Link from "next/link";
import type { Dictionary } from "@/content";
import type { KeywordPage } from "@/content/keyword-pages/he";
import { withLocale } from "@/lib/nav";
import { plural } from "@/lib/plural";
import { readingMinutes } from "@/lib/reading";
import { lastContentChange, formatMonth } from "@/lib/content-updated";
import { PageHero } from "@/components/sections/PageHero";
import { Breadcrumbs } from "@/components/sections/Breadcrumbs";
import { PageFAQ } from "@/components/sections/PageFAQ";
import { RelatedLinks } from "@/components/sections/RelatedLinks";
import { LongFormNav } from "@/components/sections/LongFormNav";
import { LongFormSection, Prose, ItemGrid } from "@/components/sections/LongForm";
import { WideContainer } from "@/components/ui/WideContainer";
import { MonoLabel } from "@/components/ui/MonoLabel";
import { Button } from "@/components/ui/Button";
import { Reveal } from "@/components/motion/Reveal";

/**
 * The search-term pages (content/keyword-pages): one page per term, Hebrew, and
 * English where content/keyword-pages/en.ts has a version.
 *
 * Same reading engine as the other long-form pages, driven by plain data so a new
 * term is a new entry in the content file, not a new component. The direct answer
 * opens the article, because it is the paragraph search engines and answer engines
 * quote; the FAQ is the last section and carries FAQPage structured data (see the
 * route).
 */
export function KeywordLandingPage({
  page,
  dict,
  locale = "he",
  contentPath = "content/keyword-pages/he.ts",
}: {
  page: KeywordPage;
  dict: Dictionary;
  locale?: "he" | "en";
  contentPath?: string;
}) {
  const seo = dict.pages.seo;
  const proof = KEYWORD_PAGE_PROOF[page.slug];
  const minutes = readingMinutes(page);
  const iso = lastContentChange([contentPath]) ?? page.datePublished.slice(0, 7);

  const sections: { title: string; body: React.ReactNode }[] = page.sections.map((s) => ({
    title: s.title,
    body: (
      <>
        {s.paragraphs?.map((p) => (
          <Prose key={p.text}>
            {p.lead ? <strong className="font-normal text-cream">{p.lead} </strong> : null}
            {p.text}
          </Prose>
        ))}
        {s.items ? <ItemGrid items={s.items} /> : null}
        {s.link ? (
          <p className="mt-[18px] font-assistant text-[16px] font-light">
            <Link
              href={withLocale(locale, s.link.href)}
              className="text-gold underline-offset-4 transition-colors hover:text-gold-light hover:underline"
            >
              {s.link.label}
            </Link>
          </p>
        ) : null}
      </>
    ),
  }));
  sections.push({ title: dict.faq.label, body: <PageFAQ items={page.faq} /> });

  const navItems = sections.map((s, i) => ({ id: `section-${i + 1}`, title: s.title }));

  return (
    <>
      <PageHero
        eyebrow={page.eyebrow}
        title={page.title}
        sub={page.sub}
        meta={
          <MonoLabel className="text-muted">
            <time dateTime={iso}>{`${seo.updated.split(":")[0]}: ${formatMonth(iso, locale)}`}</time>
            {" · "}
            {plural(seo.readingMinutes, minutes, locale)}
          </MonoLabel>
        }
        breadcrumb={
          <Breadcrumbs
            locale={locale}
            items={[{ label: dict.nav.home, href: "/" }, { label: page.eyebrow }]}
          />
        }
      />

      <WideContainer>
        <div className="grid items-start gap-[clamp(32px,5vw,72px)] lg:grid-cols-[238px_minmax(0,1fr)]">
          <LongFormNav
            label={seo.navLabel}
            countLabel={plural(seo.navCount, navItems.length, locale)}
            sections={navItems}
          />

          <article className="lg:max-w-[900px]">
            <Reveal>
              <Prose className="mt-0 text-cream">
                <strong className="font-normal">{seo.summaryLabel}: </strong>
                {page.directAnswer}
              </Prose>
              {page.stance ? <Prose>{page.stance}</Prose> : null}
            </Reveal>

            {sections.map((s, i) => (
              <Fragment key={s.title}>
                <LongFormSection id={navItems[i].id} index={i} title={s.title}>
                  {s.body}
                </LongFormSection>
                {i === 1 && proof && (
                  <ProofQuote locale={locale} placement={proof} className="mt-[clamp(40px,5vw,64px)]" />
                )}
              </Fragment>
            ))}

            <RelatedLinks locale={locale} label={dict.nav.relatedReading} items={page.related} />
          </article>
        </div>
      </WideContainer>

      <section className="mt-[clamp(56px,7vw,100px)] border-t border-[rgba(243,234,219,0.12)] py-[clamp(48px,7vw,96px)] text-center">
        <WideContainer>
          <Reveal>
            <h2 className="mx-auto max-w-[20ch] text-[clamp(1.7rem,3.4vw,2.7rem)] font-extralight leading-[1.24] tracking-[-0.02em] text-cream">
              {page.ctaTitle}
            </h2>
          </Reveal>
          <Reveal delay={0.08}>
            <p className="mx-auto mt-4 max-w-[44ch] font-assistant text-[1.02rem] font-light leading-[1.8] text-body">
              {page.ctaBody}
            </p>
          </Reveal>
          <Reveal delay={0.16}>
            <div className="mt-7 flex justify-center">
              <Button href={withLocale(locale, "/contact")}>{page.cta}</Button>
            </div>
          </Reveal>
        </WideContainer>
      </section>
    </>
  );
}
