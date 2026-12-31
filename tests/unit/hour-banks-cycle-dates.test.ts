import { beforeEach, describe, expect, it, vi } from "vitest";

// The cycle form sends plain YYYY-MM-DD dates. They are Israeli days, so
// a cycle that starts on 1.11 starts at midnight Israel time, whatever
// zone the server process runs in (Vercel and CI run in UTC). Parsing
// `${date}T00:00:00` reads midnight in the SERVER's zone and moves the
// boundary by two or three hours. The same class of bug was fixed for
// report filters (lib/timezone.ts dayStartInZone) and for the prepaid
// purchase date in this file's sibling action.

const openHourBankCycle = vi.fn(async () => ({}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/app-auth/session", () => ({
  requireUser: vi.fn(async () => ({ id: "u1", role: "SUPER_ADMIN" })),
}));
vi.mock("@/lib/app-domain/hour-banks", () => ({
  openHourBankCycle: (...args: unknown[]) => openHourBankCycle(...(args as [])),
  recordHourBankAdjustment: vi.fn(),
  loadPrepaidPackage: vi.fn(),
  previewPrepaidLoad: vi.fn(),
}));
vi.mock("@/lib/app-domain/billing", () => ({ upsertBillingPolicy: vi.fn() }));

import { bankContaining, isBankClosed } from "@/lib/app-domain/closed-bank-guard";
import { openHourBankCycleAction } from "@/app/(product)/app/(authenticated)/hour-banks/actions";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("openHourBankCycleAction() dates", () => {
  beforeEach(() => openHourBankCycle.mockClear());

  it("starts at midnight Israel time, and includes the whole end day", async () => {
    const res = await openHourBankCycleAction(
      undefined,
      form({
        clientId: "c1",
        cycleStart: "2026-11-01", // winter time, UTC+2
        cycleEnd: "2026-11-30",
        purchasedHours: "10",
      })
    );
    expect(res).toEqual({ ok: true });
    const input = (openHourBankCycle.mock.calls[0] as unknown[])[2] as { cycleStart: Date; cycleEnd: Date };
    expect(input.cycleStart.toISOString()).toBe("2026-10-31T22:00:00.000Z");
    expect(input.cycleEnd.toISOString()).toBe("2026-11-30T21:59:59.999Z");
  });

  it("uses the summer offset for a summer date", async () => {
    await openHourBankCycleAction(
      undefined,
      form({ clientId: "c1", cycleStart: "2026-07-01", cycleEnd: "2026-08-01", purchasedHours: "10" })
    );
    const input = (openHourBankCycle.mock.calls[0] as unknown[])[2] as { cycleStart: Date };
    expect(input.cycleStart.toISOString()).toBe("2026-06-30T21:00:00.000Z");
  });

  it("keeps an entry of the last day inside the cycle (31.12.2026)", async () => {
    await openHourBankCycleAction(
      undefined,
      form({ clientId: "c1", cycleStart: "2026-12-01", cycleEnd: "2026-12-31", purchasedHours: "10" })
    );
    const { cycleStart, cycleEnd } = (openHourBankCycle.mock.calls[0] as unknown[])[2] as { cycleStart: Date; cycleEnd: Date };
    const bank = { id: "b", kind: "CYCLE" as const, status: "OPEN" as const, cycleStart, cycleEnd };
    const evening = new Date("2026-12-31T17:20:00.000Z"); // 19:20 in Israel
    expect(bankContaining([bank], new Date("2026-12-31T13:00:00.000Z"))?.id).toBe("b");
    expect(isBankClosed(bank, evening)).toBe(false);
    expect(isBankClosed(bank, new Date("2026-12-31T22:00:00.000Z"))).toBe(true);
  });

  it("refuses a missing end date", async () => {
    const res = await openHourBankCycleAction(
      undefined,
      form({ clientId: "c1", cycleStart: "2026-12-01", cycleEnd: "", purchasedHours: "10" })
    );
    expect(res?.error).toBeTruthy();
    expect(openHourBankCycle).not.toHaveBeenCalled();
  });
});
