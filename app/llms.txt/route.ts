import type { Metadata } from "next";
import { getDictionary } from "@/content";
import { getAllPosts } from "@/lib/blog";
import { getAllStories } from "@/lib/customer-stories";
import {
  cleanTitle,
  metadataTitle,
  pageUrl,
  renderLlmsTxt,
  type LlmsLink,
  type LlmsLocale,
} from "@/lib/llms-txt";

import { generateMetadata as home } from "@/app/[locale]/page";
import { generateMetadata as personalOperationsManagement } from "@/app/[locale]/personal-operations-management/page";
import { generateMetadata as ankoraVsPersonalAssistant } from "@/app/[locale]/ankora-vs-personal-assistant/page";
import { generateMetadata as ankoraVsAiAssistants } from "@/app/[locale]/ankora-vs-ai-assistants/page";
import { generateMetadata as personalAssistantForExecutives } from "@/app/[locale]/personal-assistant-for-executives/page";
import { generateMetadata as personalSecretary } from "@/app/[locale]/personal-secretary/page";
import { generateMetadata as virtualSecretary } from "@/app/[locale]/virtual-secretary/page";
import { generateMetadata as householdManagement } from "@/app/[locale]/household-management/page";
import { generateMetadata as executiveOperations } from "@/app/[locale]/executive-personal-and-business-operations/page";
import { generateMetadata as dealingWithAuthorities } from "@/app/[locale]/dealing-with-authorities/page";
import { generateMetadata as howItWorks } from "@/app/[locale]/how-it-works/page";
import { generateMetadata as solutions } from "@/app/[locale]/solutions/page";
import { generateMetadata as solutionsExecutives } from "@/app/[locale]/solutions/executives/page";
import { generateMetadata as solutionsFounders } from "@/app/[locale]/solutions/founders/page";
import { generateMetadata as solutionsCompanies } from "@/app/[locale]/solutions/companies/page";
import { generateMetadata as solutionsFamilyOffice } from "@/app/[locale]/solutions/family-office/page";
import { generateMetadata as pricing } from "@/app/[locale]/pricing/page";
import { generateMetadata as roi } from "@/app/[locale]/roi/page";
import { generateMetadata as coverage } from "@/app/[locale]/coverage/page";
import { generateMetadata as technology } from "@/app/[locale]/technology/page";
import { generateMetadata as security } from "@/app/[locale]/security/page";
import { generateMetadata as about } from "@/app/[locale]/about/page";
import { generateMetadata as customerStories } from "@/app/[locale]/customer-stories/page";
import { generateMetadata as blog } from "@/app/[locale]/blog/page";
import { generateMetadata as contact } from "@/app/[locale]/contact/page";

// /llms.txt. A static folder name, so it wins over app/[locale] (which would
// otherwise take "llms.txt" as a locale and 404). Built once per deploy.
// See lib/llms-txt.ts for what goes in and why.
export const dynamic = "force-static";

type MetaFn = (props: { params: Promise<{ locale: string }> }) => Promise<Metadata>;

// The pages a reader (or an answer engine) needs to understand what Ankora
// is, grouped the way the site's own navigation groups them. Legal pages are
// left out: they are in the sitemap, and they do not describe the service.
const GROUPS: { he: string; en: string; pages: [string, MetaFn][] }[] = [
  {
    he: "השירות",
    en: "The service",
    pages: [
      ["", home],
      ["/personal-operations-management", personalOperationsManagement],
      ["/how-it-works", howItWorks],
      ["/personal-assistant-for-executives", personalAssistantForExecutives],
      // Hebrew only: their "en" metadata has no title, so pageLinks skips them there.
      ["/personal-secretary", personalSecretary],
      ["/virtual-secretary", virtualSecretary],
      ["/household-management", householdManagement],
      ["/executive-personal-and-business-operations", executiveOperations],
      ["/dealing-with-authorities", dealingWithAuthorities],
      ["/ankora-vs-personal-assistant", ankoraVsPersonalAssistant],
      ["/ankora-vs-ai-assistants", ankoraVsAiAssistants],
      ["/technology", technology],
      ["/security", security],
    ],
  },
  {
    he: "למי",
    en: "Who it is for",
    pages: [
      ["/solutions", solutions],
      ["/solutions/executives", solutionsExecutives],
      ["/solutions/founders", solutionsFounders],
      ["/solutions/companies", solutionsCompanies],
      ["/solutions/family-office", solutionsFamilyOffice],
    ],
  },
  {
    he: "מחירים ופרטים",
    en: "Pricing and details",
    pages: [
      ["/pricing", pricing],
      ["/roi", roi],
      ["/coverage", coverage],
      ["/about", about],
      ["/customer-stories", customerStories],
      ["/blog", blog],
      ["/contact", contact],
    ],
  },
];

async function pageLinks(locale: LlmsLocale, pages: [string, MetaFn][]): Promise<LlmsLink[]> {
  const links: LlmsLink[] = [];
  for (const [path, fn] of pages) {
    const m = await fn({ params: Promise.resolve({ locale }) });
    const title = metadataTitle(m);
    if (!title) continue;
    const description = typeof m.description === "string" ? m.description : undefined;
    links.push({ url: pageUrl(locale, path), title: cleanTitle(title), description });
  }
  return links;
}

async function buildLlmsTxt(): Promise<string> {
  const sections = [];
  for (const locale of ["he", "en"] as const) {
    const lang = locale === "he" ? "עברית" : "English";
    for (const g of GROUPS) {
      sections.push({ heading: `${g[locale]} (${lang})`, links: await pageLinks(locale, g.pages) });
    }
    sections.push({
      heading: `${locale === "he" ? "סיפורי לקוחות" : "Customer stories"} (${lang})`,
      links: getAllStories(locale).map((s) => ({
        url: pageUrl(locale, `/customer-stories/${s.slug}`),
        title: s.headline,
        description: s.summary,
      })),
    });
    sections.push({
      heading: `${locale === "he" ? "בלוג" : "Blog"} (${lang})`,
      links: getAllPosts(locale).map((p) => ({
        url: pageUrl(locale, `/blog/${p.slug}`),
        title: p.title,
        description: p.excerpt,
      })),
    });
  }
  return renderLlmsTxt({
    summaries: [getDictionary("he").meta.homeDescription, getDictionary("en").meta.homeDescription],
    sections,
  });
}

export async function GET() {
  return new Response(await buildLlmsTxt(), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
