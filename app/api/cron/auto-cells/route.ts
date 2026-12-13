import { recomputeAutoCells } from "@/lib/app-domain/auto-center";
import { runCron } from "@/lib/cron-run";

// 13.12.2026, stage 5 of extraction quality ("אישור אוטומטי"): the nightly
// rule that moves cells of proposals up to automatic and back to a person
// from their own numbers (lib/auto-cells.ts). Its own cron so it can be
// run by hand without running anything else. Same CRON_SECRET protection
// as the other cron routes. The summary names the cells that moved.
export async function GET(request: Request) {
  return runCron("auto-cells", request, async (step) => ({ ...(await step("recompute", () => recomputeAutoCells())) }));
}
