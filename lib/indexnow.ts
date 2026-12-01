// IndexNow (https://www.indexnow.org): tells Bing, Yandex, Seznam and the
// other participating engines which URLs changed, instead of waiting for
// them to recrawl. Google does not take part; it reads the sitemap.
//
// The key is public by design: it only proves that whoever submits URLs
// controls the site, and the site proves it by serving the key at
// keyLocation. So it is a constant here, not a secret, and it needs no
// environment variable to work on a fresh deployment.
//
// keyLocation is a fixed path rather than /<key>.txt at the root, because
// app/[locale] takes any single segment and would answer /<key>.txt as a
// locale (a 404). app/indexnow-key.txt/route.ts serves it, like /llms.txt.

import { SITE_URL } from "@/lib/site";

export const INDEXNOW_KEY = "e75f01d1eace0adc3e2e0b5320e39226";
export const INDEXNOW_KEY_PATH = "/indexnow-key.txt";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/// A URL counts as changed when its lastmod falls in this window. The job
/// runs daily; 48 hours means a post dated yesterday is still sent when one
/// run was missed, and a post saved late in the day (after that day's run)
/// goes out the next morning. Sending a URL twice is harmless.
export const INDEXNOW_WINDOW_HOURS = 48;

type SitemapEntry = { url: string; lastModified?: string | Date };

/// The sitemap URLs whose lastmod is inside the window, on this site's host
/// only. Static pages carry no lastmod (app/sitemap.ts explains why), so
/// they are never sent from here; a new or edited blog post or customer
/// story is.
export function changedUrls(entries: SitemapEntry[], now: Date, windowHours = INDEXNOW_WINDOW_HOURS): string[] {
  const host = new URL(SITE_URL).host;
  const since = now.getTime() - windowHours * 3600_000;
  const out = new Set<string>();
  for (const e of entries) {
    if (!e.lastModified) continue;
    const t = new Date(e.lastModified).getTime();
    if (Number.isNaN(t) || t < since || t > now.getTime() + 3600_000) continue;
    let u: URL;
    try {
      u = new URL(e.url);
    } catch {
      continue;
    }
    if (u.host !== host) continue;
    out.add(u.toString());
  }
  return [...out].sort();
}

export function indexNowPayload(urls: string[]) {
  return {
    host: new URL(SITE_URL).host,
    key: INDEXNOW_KEY,
    keyLocation: `${SITE_URL}${INDEXNOW_KEY_PATH}`,
    urlList: urls,
  };
}

/// Sends the list. 200 and 202 are success (202: the key is not verified
/// yet, which is normal on the first submissions). Anything else throws, so
/// the cron step fails and becomes a system issue with the status in it.
export async function submitIndexNow(urls: string[], fetchImpl: typeof fetch = fetch): Promise<{ submitted: number; status: number | null }> {
  if (urls.length === 0) return { submitted: 0, status: null };
  const res = await fetchImpl(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(indexNowPayload(urls)),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200 && res.status !== 202) {
    throw new Error(`IndexNow answered ${res.status} for ${urls.length} URLs`);
  }
  return { submitted: urls.length, status: res.status };
}
