import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";
import { ogBase } from "@/lib/seo-meta";
import { getDictionary } from "@/content";
import { keywordPagesHe, type KeywordSlug } from "@/content/keyword-pages/he";
import { SITE_URL } from "@/lib/site";
import { KeywordLandingPage } from "@/components/sections/KeywordLandingPage";
import { JsonLd } from "@/components/seo/JsonLd";
import { articleNode, orgRef } from "@/lib/schema";

/**
 * Metadata and page for the Hebrew-only search-term pages (content/keyword-pages).
 *
 * /en/<slug> has no English page, so it redirects to the closest English page the
 * entry names. The metadata for "en" is empty, which also keeps these pages out of
 * the English half of /llms.txt (it skips entries without a title).
 */
export function keywordMetadata(slug: KeywordSlug) {
  return async function generateMetadata(props: {
    params: Promise<{ locale: string }>;
  }): Promise<Metadata> {
    const { locale } = await props.params;
    if (locale !== "he") return {};
    const p = keywordPagesHe[slug];
    return {
      title: p.metaTitle,
      description: p.metaDescription,
      alternates: { canonical: `/he/${slug}` },
      openGraph: {
        ...ogBase("he", `/${slug}`),
        alternateLocale: [],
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
    const p = keywordPagesHe[slug];
    if (locale !== "he") permanentRedirect(p.enFallback);

    const dict = getDictionary("he");
    const url = `${SITE_URL}/he/${slug}`;

    const articleSchema = articleNode({
      locale: "he",
      path: `/${slug}`,
      headline: p.metaTitle,
      description: p.metaDescription,
      datePublished: p.datePublished,
      modifiedFallback: p.datePublished,
      contentPaths: ["content/keyword-pages/he.ts"],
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
        <KeywordLandingPage page={p} dict={dict} />
      </>
    );
  };
}
