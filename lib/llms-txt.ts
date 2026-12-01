// /llms.txt (https://llmstxt.org): a plain-text map of the site for AI
// answer engines. Every line is text the site already shows: the home
// meta description, and each page's own <title> and meta description as its
// generateMetadata returns them. Nothing here is written for this file, so
// it cannot say anything the pages do not.
//
// Built from the pages' metadata rather than copied, so a page whose title
// or description changes is reflected here on the next build.

import type { Metadata } from "next";
import { SITE_URL } from "@/lib/site";

export type LlmsLocale = "he" | "en";

export type LlmsLink = { url: string; title: string; description?: string };

export type LlmsSection = { heading: string; links: LlmsLink[] };

export type LlmsDoc = {
  summaries: string[];
  sections: LlmsSection[];
};

/** A page's <title>, as a string, whatever shape the Metadata title has. */
export function metadataTitle(m: Metadata): string | null {
  const t = m.title;
  if (!t) return null;
  if (typeof t === "string") return t;
  if ("absolute" in t && t.absolute) return t.absolute;
  if ("default" in t && t.default) return t.default;
  return null;
}

/** Drops the " | Ankora" suffix (and "Ankora | " prefix): the file is all Ankora. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*\|\s*Ankora\s*$/i, "")
    .replace(/^\s*Ankora\s*\|\s*/i, "")
    .trim();
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export function renderLlmsTxt(doc: LlmsDoc): string {
  const out: string[] = ["# Ankora", ""];
  for (const s of doc.summaries) out.push(`> ${oneLine(s)}`, "");
  for (const section of doc.sections) {
    if (!section.links.length) continue;
    out.push(`## ${section.heading}`, "");
    for (const l of section.links) {
      const desc = l.description ? `: ${oneLine(l.description)}` : "";
      out.push(`- [${oneLine(l.title)}](${l.url})${desc}`);
    }
    out.push("");
  }
  return out.join("\n").replace(/\n+$/, "\n");
}

export function pageUrl(locale: LlmsLocale, path: string): string {
  return `${SITE_URL}/${locale}${path}`;
}
