import { sweepMailWaits } from "@/lib/mail-scan/waits";
import { catchUpMailScan } from "@/lib/mail-scan/catch-up";
import { runCron } from "@/lib/cron-run";

// Stage 2 of "התיבות שלי" (27.11.2026): reminders for tasks that wait for an
// email reply and got none, and emails kept 14 days that nobody followed.
// The webhook runs the same sweep during the day (at most every ten
// minutes); this is the morning run that does not depend on mail arriving.
// Same CRON_SECRET protection as the other cron routes.
//
// 6.12.2026: first, the emails of the last day the webhook did not record
// (lib/mail-scan/catch-up.ts), so a reply that arrived while Unipile did not
// answer ends its wait before a reminder goes out. Each step is isolated:
// the sweep runs even when the catch-up failed.
export const maxDuration = 300;

export async function GET(request: Request) {
  return runCron("mail-waits", request, async (step) => ({
    catchUp: await step("catchUp", () => catchUpMailScan()),
    ...(await step("sweep", () => sweepMailWaits())),
  }));
}
