import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";
import { ogBase } from "@/lib/seo-meta";
import { getDictionary } from "@/content";
import { keywordPagesHe, type KeywordSlug } from "@/content/keyword-pages/he";
import { keywordPagesEn } from "@/content/keyword-pages/en";
import { SITE_URL } from "@/lib/site";
import { KeywordLandingPage } from "@/components/sections/KeywordLandingPage";
import { JsonLd } from "@/components/seo/JsonLd";
import { articleNode, orgRef } from "@/lib/schema";

/**
 * Metadata and page for the search-term pages (content/keyword-pages).
 *
 * Most are Hebrew only: /en/<slug> redirects to the closest English page the entry
 * names, and the metadata for "en" is empty, which also keeps them out of the
 * English half of /llms.txt (it skips entries without a title). A slug with an
 * entry in content/keyword-pages/en.ts is a real page in both languages, with
 * hreflang links both ways.
 */
export function keywordMetadata(slug: KeywordSlug) {
  return async function generateMetadata(props: {
    params: Promise<{ locale: string }>;
  }): Promise<Metadata> {
    const { locale } = await props.params;
    const en = keywordPagesEn[slug];
    if (locale !== "he" && !(locale === "en" && en)) return {};
    const lang = locale === "en" ? "en" : "he";
    const p = lang === "en" && en ? en : keywordPagesHe[slug];
    return {
      title: p.metaTitle,
      description: p.metaDescription,
      alternates: {
        canonical: `/${lang}/${slug}`,
        ...(en
          ? { languages: { he: `/he/${slug}`, en: `/en/${slug}`, "x-default": `/he/${slug}` } }
          : {}),
      },
      openGraph: {
        ...ogBase(lang, `/${slug}`),
        ...(en ? {} : { alternateLocale: [] }),
        title: p.metaTitle,
        description: p.metaDescription,
        type: "article",
      },
    };
  };
}

export function keywordPage(slug: KeywordSlug) {
  return async function Page(props: { params: Promise<{ locale: string }> }) {
    const { locale } = await props.params;
    const en = keywordPagesEn[slug];
    if (locale !== "he" && !(locale === "en" && en)) permanentRedirect(keywordPagesHe[slug].enFallback);
    const lang = locale === "en" ? "en" : "he";
    const p = lang === "en" && en ? en : keywordPagesHe[slug];
    const contentPath = `content/keyword-pages/${lang}.ts`;

    const dict = getDictionary(lang);
    const url = `${SITE_URL}/${lang}/${slug}`;

    const articleSchema = articleNode({
      locale: lang,
      path: `/${slug}`,
      headline: p.metaTitle,
      description: p.metaDescription,
      datePublished: p.datePublished,
      modifiedFallback: p.datePublished,
      contentPaths: [contentPath],
    });

    const faqSchema = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: p.faq.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: item.a },
      })),
    };

    const serviceSchema = {
      "@context": "https://schema.org",
      "@type": "Service",
      serviceType: p.serviceType,
      name: p.eyebrow,
      provider: orgRef,
      areaServed: "IL",
      description: p.directAnswer,
      url,
      offers: {
        "@type": "Offer",
        priceCurrency: "ILS",
        priceSpecification: {
          "@type": "UnitPriceSpecification",
          minPrice: 135,
          maxPrice: 180,
          priceCurrency: "ILS",
          unitText: "HOUR",
          valueAddedTaxIncluded: false,
        },
      },
    };

    return (
      <>
        <JsonLd id={`${slug}-service-schema`} data={serviceSchema} />
        <JsonLd id={`${slug}-faq-schema`} data={faqSchema} />
        <JsonLd id={`${slug}-article-schema`} data={articleSchema} />
        <KeywordLandingPage page={p} dict={dict} locale={lang} contentPath={contentPath} />
      </>
    );
  };
}
