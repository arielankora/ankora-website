// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { intlWrapper } from "../helpers/intl";
import { pauseUrl } from "@/lib/approval-links";
import { pauseErrorsLine } from "@/lib/auto-apply";
import { HEBREW } from "@/lib/i18n/outgoing";

// A direct link to one pause (17.11.2026). Since 13.12.2026 (stage 5,
// "אישור אוטומטי") pauses are lifted on that screen: the link Claude hands
// a manager (pauseUrl) opens it on the pause's own row, and "נכנס
// אוטומטית" keeps a short line with a link there.

vi.mock("@/components/app/toast/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/app/(product)/app/(authenticated)/knowledge/actions", () => ({
  liftAutoApplyPauseAction: vi.fn(),
  markAutoReviewedAction: vi.fn(),
  revertProposalAction: vi.fn(),
  setAutoApplyAction: vi.fn(),
}));
import { AutoApplied, type AutoApplyPauseRow } from "@/app/(product)/app/(authenticated)/knowledge/AutoApplied";

afterEach(cleanup);

const BASE = "https://www.ankora.co.il";

function pause(over: Partial<AutoApplyPauseRow>): AutoApplyPauseRow {
  return {
    id: "pz1",
    scope: "CLIENT",
    kindKey: null,
    clientName: "NUX",
    reason: "2 פריטים שנכנסו אוטומטית בוטלו",
    since: new Date("2026-11-10T10:00:00Z"),
    decisions: 0,
    approvedAsIs: 0,
    lowerBoundPct: 0,
    barMet: false,
    errorTypes: [{ type: "REVERTED", count: 2, fields: [] }],
    ...over,
  };
}

describe("the link to a pause", () => {
  it("opens \"אישור אוטומטי\" on the pause's row", () => {
    const u = new URL(pauseUrl(BASE, { id: "pz1", clientId: "c1" }));
    expect(u.pathname).toBe("/app/extraction-quality");
    expect(u.hash).toBe("#pause-pz1");
    expect(new URL(pauseUrl(BASE, { id: "pz2", clientId: null })).hash).toBe("#pause-pz2");
  });

  it("the knowledge tab says how many are active and links there, with no lift button", () => {
    const client = pause({ id: "pz1" });
    const kind = pause({ id: "pz2", scope: "KIND", kindKey: "CONTACT", clientName: null });
    render(<AutoApplied rows={[]} controls={{ enabled: true, firstEnabled: null, pauses: [client, kind] }} />, { wrapper: intlWrapper() });
    const banner = screen.getByTestId("auto-apply-pauses-banner");
    expect(banner.textContent).toContain("2");
    expect(banner.querySelector("a")?.getAttribute("href")).toBe("/app/extraction-quality");
    expect(screen.queryAllByTestId("auto-apply-pause")).toHaveLength(0);
    expect(screen.queryAllByTestId("auto-apply-lift")).toHaveLength(0);
  });
});

describe("what caused a pause, in one line", () => {
  const words = {
    type: (type: string, count: number) => `${count} ${type}`,
    field: (f: string) => (f === "role" ? "תפקיד" : null),
    line: (count: number, parts: string) => `${count}: ${parts}`,
  };

  it("names each type with its fields, a field with no label by its name, three at most", () => {
    expect(
      pauseErrorsLine(words, [
        { type: "UPDATED", count: 2, fields: ["role", "emails", "phones", "name"] },
        { type: "REMOVED", count: 1, fields: [] },
      ])
    ).toBe("3: 2 UPDATED (תפקיד, emails, phones), 1 REMOVED");
    expect(pauseErrorsLine(words, [])).toBeNull();
  });

  it("in the screen's Hebrew words, as list_approvals gives it", () => {
    const he = { type: (type: string, count: number) => HEBREW.root(`knowledge.auto.errorTypes.${type}`, { count }), field: () => "תפקיד", line: (count: number, parts: string) => HEBREW.root("knowledge.auto.pauseErrors", { count, parts }) };
    expect(pauseErrorsLine(he, [{ type: "UPDATED", count: 2, fields: ["role"] }, { type: "REMOVED", count: 1, fields: [] }])).toBe("3 טעויות: 2 עריכות (תפקיד), מחיקה אחת");
  });
});
