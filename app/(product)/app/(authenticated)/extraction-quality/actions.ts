"use server";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/app-auth/session";
import { ForbiddenError } from "@/lib/app-auth/permissions";
import { domainErrorText } from "@/lib/i18n/domain-errors";
import { unexpectedActionError } from "@/lib/action-errors";
import { demoteAutoCell, promoteAutoCell } from "@/lib/app-domain/auto-cell-decisions";
import { qualityWindow } from "@/lib/app-domain/extraction-quality";

// Stage 3 of extraction quality (12.12.2026): "להעביר לאוטומטי" and
// "להחזיר לאישור ידני" on a cell of "איכות החילוץ", managers only. Screen
// only, on purpose: the connector has no tool for it
// (lib/app-domain/auto-cell-decisions.ts).

type FormState = { error?: string; ok?: boolean };

async function friendlyError(err: unknown): Promise<string> {
  const t = await getTranslations("extractionQuality.promotion");
  if (err instanceof ForbiddenError) return t("forbidden");
  const domain = await domainErrorText(err);
  if (domain) return domain;
  return unexpectedActionError(err, t("generic"), "extraction-quality");
}

function done(): FormState {
  revalidatePath("/app/extraction-quality");
  revalidatePath("/app/approvals");
  return { ok: true };
}

/// The window the manager was looking at: the cell is checked again
/// against its numbers (promoteAutoCell).
export async function promoteAutoCellAction(key: string, window: { days?: number | null; since?: string | null }): Promise<FormState> {
  const user = await requireUser();
  try {
    const since = window.since && /^\d{4}-\d{2}-\d{2}$/.test(window.since) ? new Date(`${window.since}T00:00:00Z`) : null;
    await promoteAutoCell(user, key, qualityWindow({ days: window.days ?? null, since }));
  } catch (err) {
    return { error: await friendlyError(err) };
  }
  return done();
}

export async function demoteAutoCellAction(key: string): Promise<FormState> {
  const user = await requireUser();
  try {
    await demoteAutoCell(user, key);
  } catch (err) {
    return { error: await friendlyError(err) };
  }
  return done();
}
