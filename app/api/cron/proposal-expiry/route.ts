import { expireStaleTaskProposals } from "@/lib/app-domain/proposal-expiry";
import { runCron } from "@/lib/cron-run";

// 12.12.2026: closes task proposals nobody decided within 14 days
// (lib/proposal-expiry.ts). Its own cron so it can be run by hand without
// running anything else. Same CRON_SECRET protection as the other cron
// routes. The summary says how many expired, per client id.
export async function GET(request: Request) {
  return runCron("proposal-expiry", request, async (step) => ({ ...(await step("expire", () => expireStaleTaskProposals())) }));
}
