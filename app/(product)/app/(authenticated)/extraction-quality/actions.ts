"use server";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/app-auth/session";
import { ForbiddenError } from "@/lib/app-auth/permissions";
import { domainErrorText } from "@/lib/i18n/domain-errors";
import { unexpectedActionError } from "@/lib/action-errors";
import { recomputeAutoCells, setCellOverride } from "@/lib/app-domain/auto-center";
import { liftAutoApplyPause } from "@/lib/app-domain/auto-apply";
import type { CellOverride } from "@/lib/auto-cells";

// "אישור אוטומטי" (13.12.2026, stage 5): a manager's hold on a cell
// ("להשאיר ידני תמיד", "אוטומטי גם מתחת לרף", or back to the rule), and
// lifting a client's pause, managers only. Screen only, on purpose: which
// proposals enter a client file with no person is a manager's decision
// about automation, not something Claude takes (lib/app-domain/auto-center.ts).

type FormState = { error?: string; ok?: boolean };

async function friendlyError(err: unknown): Promise<string> {
  const t = await getTranslations("extractionQuality.center");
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

export async function setCellOverrideAction(key: string, override: CellOverride | null): Promise<FormState> {
  const user = await requireUser();
  try {
    if (override !== null && override !== "FORCE_AUTO" && override !== "FORCE_MANUAL") throw new Error("bad override");
    await setCellOverride(user, key, override);
  } catch (err) {
    return { error: await friendlyError(err) };
  }
  return done();
}

/// "להחזיר לכניסה אוטומטית": a manager lifts a pause, here since stage 5;
/// the rule runs again after.
export async function liftPauseAction(id: string): Promise<FormState> {
  const user = await requireUser();
  try {
    await liftAutoApplyPause(user, id);
    await recomputeAutoCells();
  } catch (err) {
    return { error: await friendlyError(err) };
  }
  return done();
}
