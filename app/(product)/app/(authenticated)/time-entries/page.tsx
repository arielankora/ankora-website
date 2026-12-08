import { requireUser } from "@/lib/app-auth/session";
import { timed } from "@/lib/slow-log";
import { can } from "@/lib/app-auth/permissions";
import { listTimeEntriesForAdmin } from "@/lib/app-domain/time-entries";
import { aiExcludedRowIds } from "@/lib/app-domain/ai-exclusion-db";
import { listClients } from "@/lib/app-domain/clients";
import { listCategories } from "@/lib/app-domain/categories";
import { listUsers } from "@/lib/app-domain/users";
import { Forbidden } from "@/components/app/Forbidden";
import { FilterBar } from "./FilterBar";
import { AdminCreateEntryForm } from "./AdminCreateEntryForm";
import { EntriesTable } from "./EntriesTable";
import { dayEndInZone, dayStartInZone } from "@/lib/timezone";
import { getTranslations } from "next-intl/server";
import { formatDuration } from "@/lib/time-entry-format";
import { formatDateKeyShort } from "@/lib/date-key-format";

export const metadata = { robots: { index: false, follow: false } };

const TIMEZONE = "Asia/Jerusalem";

function parseDate(value?: string): Date | undefined {
  // Israel's midnight, not the server's (UTC on Vercel). See dayStartInZone.
  return dayStartInZone(value);
}

// Overnight bug-hunt (docs/adr/0001 section 19.5): same end-of-day fix as
// the Reports screen/export route - "to" parsed as midnight excluded the
// entire selected end date from listTimeEntriesForAdmin's gte/lte range.
function parseDateEndOfDay(value?: string): Date | undefined {
  return dayEndInZone(value);
}

// Spec 12 Admin screens table: "Time Entries - cross-client table +
// filters + edits + revisions."
export default async function AdminTimeEntriesPage(
  props: {
    searchParams: Promise<{ clientId?: string; userId?: string; from?: string; to?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const t = await getTranslations("timeEntriesAdmin.page");

  if (!can(user.role, "time_entry.edit_others")) {
    return (
      <>
        <Forbidden />
      </>
    );
  }

  const from = parseDate(searchParams.from);
  const to = parseDateEndOfDay(searchParams.to);

  // Measured, because a Server Action's response carries the re-render of
  // every path it revalidates - so a screen that is slow to load makes the
  // save that revalidated it look slow, and the two are indistinguishable
  // from the browser. See lib/slow-log.ts.
  const [entries, clients, allCategories, users] = await timed("screen.time-entries.load", () =>
    Promise.all([
      listTimeEntriesForAdmin({
        clientId: searchParams.clientId || undefined,
        userId: searchParams.userId || undefined,
        from,
        to,
      }),
      listClients(),
      listCategories(),
      listUsers(),
    ])
  );

  const activeClients = clients.filter((c) => c.status === "ACTIVE");
  // ADR 0006: an entry of a client or task marked "בלי AI" (its note is
  // that work's content) is kept from the browser's translator.
  const excludedEntries = await aiExcludedRowIds(entries);
  const employees = users.filter((u) => u.role !== "CLIENT_USER" && u.status === "ACTIVE");

  // Hadas, 7.12.2026 ("הסינון לא עובד"): the screen gave no sign that a
  // filter had run, so a range that covered every entry of the chosen
  // person looked like no filter at all. This line says what is shown and
  // which filter produced it. Names come from the full lists, so a filter
  // on an archived client or a former employee still reads by name.
  const sl = await getTranslations("timeEntriesAdmin.summary");
  const clientName = searchParams.clientId ? clients.find((c) => c.id === searchParams.clientId)?.name : undefined;
  const userName = searchParams.userId ? users.find((u) => u.id === searchParams.userId)?.name : undefined;
  const fromLabel = from ? formatDateKeyShort(searchParams.from) : null;
  const toLabel = to ? formatDateKeyShort(searchParams.to) : null;
  const range =
    fromLabel && toLabel
      ? sl("range", { from: fromLabel, to: toLabel })
      : fromLabel
        ? sl("rangeFrom", { from: fromLabel })
        : toLabel
          ? sl("rangeTo", { to: toLabel })
          : sl("allDates");
  const runningCount = entries.filter((e) => e.actualSeconds === null).length;
  const totalSeconds = entries.reduce((sum, e) => sum + (e.actualSeconds ?? 0), 0);
  const summary = [
    sl("count", { count: entries.length }),
    sl("total", { duration: formatDuration(totalSeconds) }),
    clientName ?? sl("allClients"),
    userName ?? sl("allEmployees"),
    range,
  ].join(" · ");

  return (
    <>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-medium text-app-text-primary">{t("title")}</h1>
          <p className="mt-1 text-sm text-app-text-secondary">{t("subtitle")}</p>
        </div>

        <FilterBar
          clients={activeClients.map((c) => ({ id: c.id, name: c.name }))}
          users={employees.map((u) => ({ id: u.id, name: u.name }))}
          current={searchParams}
        />

        <AdminCreateEntryForm
          users={employees.map((u) => ({ id: u.id, name: u.name }))}
          clients={activeClients.map((c) => ({ id: c.id, name: c.name }))}
          categories={allCategories
            .filter((cat) => cat.active)
            .map((cat) => ({ id: cat.id, name: cat.name, clientId: cat.clientId }))}
        />

        <p className="text-sm text-app-text-secondary" data-testid="time-entries-summary" dir="auto">
          {summary}
          {runningCount > 0 ? ` (${sl("running", { count: runningCount })})` : ""}
        </p>

        <EntriesTable
          entries={entries.map((entry) => ({
            id: entry.id,
            startAt: entry.startAt.toISOString(),
            endAt: entry.endAt?.toISOString() ?? null,
            actualSeconds: entry.actualSeconds,
            note: entry.note,
            isEdited: entry.isEdited,
            isOverlapConfirmed: entry.isOverlapConfirmed,
            source: entry.source,
            userName: entry.user.name,
            clientName: entry.client.name,
            categoryName: entry.category.name,
            updatedAt: entry.updatedAt.toISOString(),
            aiExcluded: excludedEntries.has(entry.id),
          }))}
        />
      </div>
    </>
  );
}
