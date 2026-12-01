#!/usr/bin/env node
//
// Weekly SEO / AIO crawl of the public site.
//
//   node scripts/seo/site-audit.mjs [--base https://www.ankora.co.il] [--out report.json]
//
// Reads /sitemap.xml, fetches every URL in it and checks what a search engine
// or an AI crawler sees: status, title and description length, canonical,
// hreflang, a single H1, JSON-LD types, word count, image alt text and HTML
// weight. It also checks /robots.txt (are the AI crawlers allowed), /llms.txt
// and the redirect chain from the bare http domain.
//
// No dependencies: plain Node 20+, regex parsing. The page HTML is server
// rendered, so what fetch() gets is what a crawler gets.
//
// Used by the weekly SEO / GEO scheduled task (ops). It only reads: GET
// requests against the public site, nothing else.

import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const LIMITS = {
  titleMin: 30,
  titleMax: 60,
  descriptionMin: 70,
  descriptionMax: 160,
  thinWords: 300,
  heavyHtmlBytes: 250_000,
};

export const AI_BOTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Bingbot",
  "Applebot-Extended",
  "CCBot",
];

const UA = "Mozilla/5.0 (compatible; AnkoraSeoAudit/1.0; +https://www.ankora.co.il)";

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k in ENTITIES) return ENTITIES[k];
    if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16));
    if (k.startsWith("#")) return String.fromCodePoint(parseInt(k.slice(1), 10));
    return m;
  });
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!m) return null;
  return decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
}

function tags(html, name) {
  return html.match(new RegExp(`<${name}\\b[^>]*>`, "gi")) ?? [];
}

function stripTags(s) {
  return decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function parseSitemap(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]));
}

function jsonLdTypes(html) {
  const types = new Set();
  let errors = 0;
  const blocks = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) ?? [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    const t = node["@type"];
    if (typeof t === "string") types.add(t);
    else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && types.add(x));
    for (const v of Object.values(node)) if (v && typeof v === "object") visit(v);
  };
  for (const b of blocks) {
    const body = b.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "");
    try {
      visit(JSON.parse(body));
    } catch {
      errors += 1;
    }
  }
  return { blocks: blocks.length, types: [...types].sort(), errors };
}

// Visible text, for the word count. Drops script, style, noscript, svg,
// template and the head; keeps everything a reader sees.
export function visibleText(html) {
  const body = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  return stripTags(
    body.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " "),
  );
}

export function parsePage(html, url) {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? html;
  const title = stripTags(head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") || null;
  const metas = tags(head, "meta");
  const metaBy = (key, val) => metas.find((t) => (attr(t, key) ?? "").toLowerCase() === val);
  const description = (() => {
    const t = metaBy("name", "description");
    return t ? attr(t, "content") : null;
  })();
  const robotsMeta = (() => {
    const t = metaBy("name", "robots");
    return t ? attr(t, "content") : null;
  })();
  const links = tags(head, "link");
  const canonicalTag = links.find((t) => (attr(t, "rel") ?? "").toLowerCase() === "canonical");
  const canonical = canonicalTag ? attr(canonicalTag, "href") : null;
  const hreflang = Object.fromEntries(
    links
      .filter((t) => (attr(t, "rel") ?? "").toLowerCase() === "alternate" && attr(t, "hreflang"))
      .map((t) => [attr(t, "hreflang"), attr(t, "href")]),
  );
  const htmlLang = attr(tags(html, "html")[0] ?? "", "lang");
  const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => stripTags(m[1]));
  const imgs = tags(html, "img");
  const images = {
    total: imgs.length,
    missingAlt: imgs.filter((t) => attr(t, "alt") === null).length,
    emptyAlt: imgs.filter((t) => attr(t, "alt") === "").length,
    // next/image renders /_next/image URLs in src or srcset.
    notOptimized: imgs.filter((t) => !/\/_next\/image/.test(`${attr(t, "src") ?? ""} ${attr(t, "srcset") ?? ""}`)).length,
  };
  const words = visibleText(html).split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const ld = jsonLdTypes(html);

  const issues = [];
  if (!title) issues.push("title: missing");
  else if (title.length > LIMITS.titleMax) issues.push(`title: ${title.length} chars (> ${LIMITS.titleMax})`);
  else if (title.length < LIMITS.titleMin) issues.push(`title: ${title.length} chars (< ${LIMITS.titleMin})`);
  if (!description) issues.push("description: missing");
  else if (description.length > LIMITS.descriptionMax)
    issues.push(`description: ${description.length} chars (> ${LIMITS.descriptionMax})`);
  else if (description.length < LIMITS.descriptionMin)
    issues.push(`description: ${description.length} chars (< ${LIMITS.descriptionMin})`);
  if (!canonical) issues.push("canonical: missing");
  else if (url && stripSlash(canonical) !== stripSlash(url)) issues.push(`canonical: points to ${canonical}`);
  for (const l of ["he", "en", "x-default"]) if (!hreflang[l]) issues.push(`hreflang: no ${l}`);
  if (h1s.length !== 1) issues.push(`h1: ${h1s.length} found`);
  if (ld.blocks === 0) issues.push("json-ld: none");
  if (ld.errors) issues.push(`json-ld: ${ld.errors} block(s) do not parse`);
  if (words < LIMITS.thinWords) issues.push(`thin: ${words} words`);
  if (images.missingAlt) issues.push(`img: ${images.missingAlt} without alt`);
  if (images.notOptimized) issues.push(`img: ${images.notOptimized} not served through next/image`);
  if (robotsMeta && /noindex/i.test(robotsMeta)) issues.push(`robots meta: ${robotsMeta}`);
  if (html.length > LIMITS.heavyHtmlBytes) issues.push(`html: ${Math.round(html.length / 1024)} KB`);

  return {
    title,
    titleLength: title?.length ?? 0,
    description,
    descriptionLength: description?.length ?? 0,
    canonical,
    hreflang,
    htmlLang,
    h1: h1s,
    jsonLd: ld,
    words,
    images,
    robotsMeta,
    htmlBytes: html.length,
    issues,
  };
}

function stripSlash(u) {
  return u.replace(/\/+$/, "");
}

// Which AI crawlers robots.txt lets fetch "/". Follows the usual rule: the
// most specific matching group wins, "*" is the fallback.
export function robotsAccess(txt, bots = AI_BOTS) {
  const groups = [];
  let cur = null;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, k, v] = m;
    const key = k.toLowerCase();
    if (key === "user-agent") {
      if (!cur || cur.rules.length) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(v.toLowerCase());
    } else if (cur && (key === "allow" || key === "disallow")) {
      cur.rules.push({ allow: key === "allow", path: v });
    }
  }
  const verdict = (g) => {
    if (!g) return "allowed";
    let best = null;
    for (const r of g.rules) {
      if (r.path === "" || !"/".startsWith(r.path.replace(/\*$/, ""))) continue;
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
    return !best || best.allow ? "allowed" : "blocked";
  };
  const star = groups.find((g) => g.agents.includes("*"));
  const out = {};
  for (const b of bots) {
    const g = groups.find((x) => x.agents.includes(b.toLowerCase()));
    out[b] = g ? verdict(g) : `${verdict(star)} (via *)`;
  }
  const sitemaps = [...txt.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]);
  return { bots: out, sitemaps };
}

async function get(url, { redirect = "follow" } = {}) {
  const res = await fetch(url, { redirect, headers: { "user-agent": UA, accept: "text/html,*/*" } });
  const body = redirect === "manual" ? "" : await res.text();
  return { status: res.status, url: res.url, location: res.headers.get("location"), body };
}

async function redirectChain(start, max = 6) {
  const hops = [];
  let url = start;
  for (let i = 0; i < max; i++) {
    const r = await get(url, { redirect: "manual" });
    hops.push({ url, status: r.status });
    if (r.status < 300 || r.status >= 400 || !r.location) break;
    url = new URL(r.location, url).toString();
  }
  return hops;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const n = i++;
        out[n] = await fn(items[n]);
      }
    }),
  );
  return out;
}

export async function audit(base) {
  const origin = stripSlash(base);
  const sitemap = await get(`${origin}/sitemap.xml`);
  const urls = sitemap.status === 200 ? parseSitemap(sitemap.body) : [];
  // The sitemap lists production URLs. When auditing another origin (a
  // preview deployment), fetch the same paths from that origin.
  const fetchUrl = (u) => {
    const p = new URL(u);
    return `${origin}${p.pathname}${p.search}`;
  };
  const pages = await pool(urls, 6, async (u) => {
    try {
      const r = await get(fetchUrl(u));
      const parsed = r.status === 200 ? parsePage(r.body, u) : { issues: [`status ${r.status}`] };
      return { url: u, status: r.status, finalUrl: r.url, ...parsed };
    } catch (e) {
      return { url: u, status: 0, issues: [`fetch failed: ${e.message}`] };
    }
  });
  const robots = await get(`${origin}/robots.txt`);
  const llms = await get(`${origin}/llms.txt`);
  const llmsFull = await get(`${origin}/llms-full.txt`);
  const apex = new URL(origin).hostname.replace(/^www\./, "");
  let chain = [];
  try {
    chain = await redirectChain(`http://${apex}/`);
  } catch (e) {
    chain = [{ url: `http://${apex}/`, status: 0, error: e.message }];
  }

  const titleDup = dupes(pages, "title");
  const descDup = dupes(pages, "description");
  const issueCounts = {};
  for (const p of pages)
    for (const i of p.issues ?? []) {
      const k = i.split(":")[0];
      issueCounts[k] = (issueCounts[k] ?? 0) + 1;
    }

  return {
    base: origin,
    at: new Date().toISOString(),
    sitemap: { status: sitemap.status, urls: urls.length },
    statusCounts: count(pages.map((p) => p.status)),
    issueCounts,
    duplicateTitles: titleDup,
    duplicateDescriptions: descDup,
    robots: { status: robots.status, ...(robots.status === 200 ? robotsAccess(robots.body) : {}) },
    llmsTxt: { status: llms.status, bytes: llms.status === 200 ? llms.body.length : 0 },
    llmsFullTxt: { status: llmsFull.status },
    apexRedirectChain: chain,
    pages,
  };
}

function count(arr) {
  const o = {};
  for (const x of arr) o[x] = (o[x] ?? 0) + 1;
  return o;
}

function dupes(pages, key) {
  const by = {};
  for (const p of pages) if (p[key]) (by[p[key]] ??= []).push(p.url);
  return Object.entries(by)
    .filter(([, v]) => v.length > 1)
    .map(([value, urls]) => ({ value, urls }));
}

export function summarize(r) {
  const lines = [];
  lines.push(`base: ${r.base}  at: ${r.at}`);
  lines.push(`sitemap: ${r.sitemap.status}, ${r.sitemap.urls} urls; status: ${JSON.stringify(r.statusCounts)}`);
  lines.push(`robots.txt: ${r.robots.status}; llms.txt: ${r.llmsTxt.status}; llms-full.txt: ${r.llmsFullTxt.status}`);
  if (r.robots.bots) {
    const blocked = Object.entries(r.robots.bots).filter(([, v]) => v.startsWith("blocked"));
    lines.push(`ai bots blocked in robots.txt: ${blocked.length ? blocked.map(([b]) => b).join(", ") : "none"}`);
  }
  lines.push(`apex redirect: ${r.apexRedirectChain.map((h) => `${h.status} ${h.url}`).join(" -> ")}`);
  lines.push(`issues by kind (pages): ${JSON.stringify(r.issueCounts)}`);
  lines.push(`duplicate titles: ${r.duplicateTitles.length}; duplicate descriptions: ${r.duplicateDescriptions.length}`);
  for (const p of r.pages) {
    if (!p.issues?.length) continue;
    lines.push(`- ${new URL(p.url).pathname}: ${p.issues.join("; ")}`);
  }
  return lines.join("\n");
}

async function main(argv) {
  const arg = (name, def) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };
  const base = arg("--base", "https://www.ankora.co.il");
  const out = arg("--out", null);
  const r = await audit(base);
  if (out) writeFileSync(out, JSON.stringify(r, null, 2));
  console.log(summarize(r));
  if (r.sitemap.status !== 200 || r.sitemap.urls === 0) process.exitCode = 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`site-audit failed: ${e.message}`);
    process.exitCode = 1;
  });
}
