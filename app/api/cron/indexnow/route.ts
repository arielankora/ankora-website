import sitemap from "@/app/sitemap";
import { runCron } from "@/lib/cron-run";
import { isProductionDeployment } from "@/lib/env";
import { changedUrls, submitIndexNow } from "@/lib/indexnow";

// Daily (vercel.json): tells IndexNow (Bing and the other participating
// engines) which sitemap URLs changed or were added in the last 48 hours,
// by lastmod. It only sends a list of public URLs; it writes nothing but
// its cron_runs row. Same CRON_SECRET protection as the other cron routes.
// Only production submits: a preview's sitemap names the production URLs,
// but a preview has no business announcing them.
export async function GET(request: Request) {
  return runCron("indexnow", request, async (step) => {
    if (!isProductionDeployment()) return { skipped: "not production" };
    const urls = changedUrls(sitemap(), new Date());
    const sent = await step("submit", () => submitIndexNow(urls));
    return { changed: urls.length, sent };
  });
}
