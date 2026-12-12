import "server-only";
import { prisma } from "@/lib/prisma";
import { activeCellKeys, AUTO_CELLS_KEY, readAutoCells, type PromotedCell } from "@/lib/auto-cells";

// Stage 3 of extraction quality (12.12.2026): the cells a manager moved to
// automatic, read from their AppSetting (rules in lib/auto-cells.ts). Every
// reader of a proposal's tier that decides something passes
// promotedCellKeys() into it (lib/knowledge-proposals.ts, TierInput):
// auto-apply on arrival, the snapshot on arrival, approving together, the
// review screen, list_approvals and get_proposal_stats. Moving and sending
// back are in lib/app-domain/auto-cell-decisions.ts.

/// Every entry, those sent back included, oldest first.
export async function autoCells(): Promise<PromotedCell[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: AUTO_CELLS_KEY } });
  return row ? readAutoCells(row.value) : [];
}

/// The keys of the cells in force now.
export async function promotedCellKeys(): Promise<Set<string>> {
  return activeCellKeys(await autoCells());
}
