import "server-only";
import type { Prisma, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canManageClients, ForbiddenError } from "@/lib/app-auth/permissions";
import { recordAudit } from "@/lib/app-auth/audit";
import { DomainError } from "@/lib/domain-error";
import { activeCellKeys, AUTO_CELLS_KEY, promotionBlocker, readAutoCells, splitCellKey, writeAutoCells, type PromotedCell } from "@/lib/auto-cells";
import { extractionQuality, type QualityWindow } from "@/lib/app-domain/extraction-quality";

// Stage 3 of extraction quality (12.12.2026): a manager moves a cell to
// automatic ("להעביר לאוטומטי") or sends it back to a person ("להחזיר
// לאישור ידני"), on "איכות החילוץ". The same managers as the switch for
// auto-apply and lifting its pauses (canManageClients). Screen only, on
// purpose: which proposals enter a client file with no person is an
// admin's decision about automation, not something Claude takes.
//
// Moving is checked again here against the numbers of the window the
// manager was looking at, not trusted from the button: a high level, a
// kind "ביטול" can take back, and the cell passes the bar.

async function stored(): Promise<PromotedCell[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: AUTO_CELLS_KEY } });
  return row ? readAutoCells(row.value) : [];
}

async function save(actor: User, cells: PromotedCell[]) {
  const value = writeAutoCells(cells) as unknown as Prisma.InputJsonValue;
  await prisma.appSetting.upsert({ where: { key: AUTO_CELLS_KEY }, create: { key: AUTO_CELLS_KEY, value, updatedById: actor.id }, update: { value, updatedById: actor.id } });
}

export async function promoteAutoCell(actor: User, key: string, window: QualityWindow): Promise<PromotedCell> {
  if (!canManageClients(actor.role)) throw new ForbiddenError("רק מנהל מעביר משבצת לאוטומטי.");
  if (!splitCellKey(key)) throw new DomainError("autoCells.unknownCell", "המשבצת לא מוכרת.");
  const report = await extractionQuality(actor, window);
  const cell = report.cells.find((c) => c.key === key);
  if (!cell) throw new DomainError("autoCells.unknownCell", "המשבצת לא מוכרת.");
  const cells = await stored();
  const why = promotionBlocker(cell, activeCellKeys(cells));
  if (why) throw new DomainError("autoCells.notEligible", promotionRefusal(why), { reason: why });
  const entry: PromotedCell = { key, promotedAt: new Date(), promotedById: actor.id, note: null, demotedAt: null, demotedById: null };
  await save(actor, [...cells, entry]);
  await recordAudit({
    actorId: actor.id,
    action: "knowledge.auto_cell_promote",
    entityType: "AppSetting",
    entityId: AUTO_CELLS_KEY,
    after: { cell: key, decided: cell.decided, good: cell.good, lowerBound: cell.lowerBound, since: window.since.toISOString(), until: window.until.toISOString() },
  });
  return entry;
}

export async function demoteAutoCell(actor: User, key: string): Promise<PromotedCell> {
  if (!canManageClients(actor.role)) throw new ForbiddenError("רק מנהל מחזיר משבצת לאישור ידני.");
  const cells = await stored();
  const i = cells.findIndex((c) => c.key === key && !c.demotedAt);
  if (i < 0) throw new DomainError("autoCells.notPromoted", "המשבצת כבר לא באוטומטי.");
  const entry: PromotedCell = { ...cells[i], demotedAt: new Date(), demotedById: actor.id };
  await save(actor, cells.map((c, j) => (j === i ? entry : c)));
  await recordAudit({
    actorId: actor.id,
    action: "knowledge.auto_cell_demote",
    entityType: "AppSetting",
    entityId: AUTO_CELLS_KEY,
    before: { cell: key, promotedAt: cells[i].promotedAt.toISOString() },
    after: { cell: key, demotedAt: entry.demotedAt!.toISOString() },
  });
  return entry;
}

/// promotionBlocker in Hebrew, for the record and for a reader without a
/// dictionary. The screen words the code (domainErrors.autoCells.notEligible).
export function promotionRefusal(why: NonNullable<ReturnType<typeof promotionBlocker>>): string {
  switch (why) {
    case "promoted":
      return "המשבצת כבר באוטומטי.";
    case "auto":
      return "המשבצת כבר נכנסת אוטומטית לפי הכלל הקבוע.";
    case "notHigh":
      return "רק משבצת ברמת בדיקה גבוהה עוברת לאוטומטי.";
    case "noRevert":
      return "אין ביטול לסוג הזה: פריט שנכנס בטעות לא יוצא מהתיק בלחיצה, אז הוא לא נכנס בלי אדם.";
    case "belowBar":
      return "המשבצת לא עוברת את הרף בחלון הזה (לפחות 30 החלטות, וגבול תחתון של 85% לפחות).";
  }
}
