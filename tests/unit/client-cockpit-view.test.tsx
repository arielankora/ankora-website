// @vitest-environment jsdom
import { describe, expect, it, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { intlWrapper } from "../helpers/intl";
import { CockpitView } from "@/app/(product)/app/(authenticated)/clients/[clientId]/overview/CockpitView";
import { COCKPIT_CLUSTERS } from "@/lib/client-cockpit";
import type { ClientCockpit } from "@/lib/app-domain/client-cockpit";

afterEach(cleanup);

const now = new Date(2026, 11, 12);
const rule = {
  id: "r1",
  text: "חשבוניות עד 5,000 ש\"ח מאושרות בלי לשאול",
  status: "CONFIRMED" as const,
  sources: [{ code: "S3", at: "50:00", title: "פגישת היכרות", details: "תמלול" }],
  history: ["גרסה קודמת (הוחלפה 1.11): עד 3,000"],
  notes: [],
  toResolve: null,
  doNotDisclose: null,
  checkedIn: ["P2 תשלום ספקים"],
  process: null,
};
const data: ClientCockpit = {
  clientName: "לקוח",
  generatedAt: now,
  counts: { total: 12, confirmed: 9, uncertain: 2, questions: 1, withHistory: 1, timestamped: 4, citations: 7 },
  clusters: COCKPIT_CLUSTERS.map((c) => ({ key: c.key, count: c.key === "rules" ? 1 : 0, uncertain: 0, items: c.key === "rules" ? [rule] : [] })),
  topSources: [{ code: "S3", title: "פגישת היכרות", details: "תמלול", citations: 3 }],
  sources: { total: 5, kinds: { MEETING: 2, WHATSAPP: 1, EMAIL: 2, PERSON: 0, DOCUMENT: 0, TASK: 0 }, byFortnight: [{ start: now, count: 5 }], undated: 0 },
  processes: [{ id: "p2", code: "P2", title: "תשלום ספקים", kind: "PROCESS", status: "ACTIVE", transition: "WITH_ANKORA", trigger: "כל חודש", approvedVersion: 2, next: new Date(2026, 11, 20), openRuns: 1, lastRunAt: null }],
  timeline: [{ id: "d1", title: "דוח רבעוני", at: new Date(2027, 0, 15), lane: "date", offset: 0.4 }],
  tasks: { open: 3, buckets: { OURS: 2, CLIENT: 1, THIRD_PARTY: 0, APPROVAL: 0 }, overdue: 1, runs: 1, clientVisible: 0 },
  control: [],
} as unknown as ClientCockpit;

describe("client cockpit screen", () => {
  it("shows the map and the numbers, and opens an item's source, history and uses", () => {
    render(<CockpitView data={data} clientId="c1" />, { wrapper: intlWrapper() });
    expect(screen.getByText("המוח של הלקוח")).toBeTruthy();
    expect(screen.getByRole("button", { name: /כללים/, pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /חשבוניות עד/ }));
    const card = screen.getByRole("dialog");
    expect(card.textContent).toContain("S3 50:00");
    expect(card.textContent).toContain("גרסה קודמת (הוחלפה 1.11): עד 3,000");
    expect(card.textContent).toContain("נבדק בתהליך P2 תשלום ספקים");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
