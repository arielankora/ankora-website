import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageBack } from "@/components/app/BackSlot";
import { requireUser } from "@/lib/app-auth/session";
import { ForbiddenError } from "@/lib/app-auth/permissions";
import { buildClientCockpit } from "@/lib/app-domain/client-cockpit";
import { CockpitView } from "./CockpitView";

// The client cockpit (12.12.2026, Ariel): how much is known about the
// client, where it came from, and what it sets in motion. Read only; every
// item is fixed on the client screen.

export const metadata = { robots: { index: false, follow: false } };

export default async function ClientOverviewPage(props: { params: Promise<{ clientId: string }> }) {
  const { clientId } = await props.params;
  const user = await requireUser();
  let data;
  try {
    data = await buildClientCockpit(user, clientId);
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }
  const t = await getTranslations("clients.cockpit");
  return (
    <article className="mx-auto max-w-6xl space-y-5">
      <div>
        <PageBack href={`/app/clients/${clientId}`} label={data.clientName} />
        <h1 className="mt-3 text-xl font-medium text-app-text-primary">{t("title", { name: data.clientName })}</h1>
        <p className="mt-1 text-sm text-app-text-secondary">{t("lead")}</p>
      </div>
      <CockpitView data={data} clientId={clientId} />
    </article>
  );
}
