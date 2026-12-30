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
  topSources: [{ code: "S3", title: "פגישת היכרות", details: "תמלול", citations: 3, items: [{ text: rule.text, status: "CONFIRMED" }] }],
  sources: { total: 5, kinds: { MEETING: 2, WHATSAPP: 1, EMAIL: 2, PERSON: 0, DOCUMENT: 0, TASK: 0 }, byFortnight: [{ start: new Date(2026, 10, 30), count: 2 }, { start: new Date(2026, 11, 14), count: 3 }], undated: 0 },
  processes: [{ id: "p2", code: "P2", title: "תשלום ספקים", kind: "PROCESS", status: "ACTIVE", transition: "WITH_ANKORA", trigger: "כל חודש", approvedVersion: 2, next: new Date(2026, 11, 20), openRuns: 1, lastRunAt: null }],
  timeline: [
    { id: "d1", title: "דוח רבעוני", processId: null, at: new Date(2027, 0, 15), lane: "date", offset: 0.4 },
    { id: "d2", title: "הרצה חודשית", processId: "p2", at: new Date(2026, 11, 20), lane: "run", offset: 0.1 },
  ],
  tasks: { open: 3, buckets: { OURS: 2, CLIENT: 1, THIRD_PARTY: 0, APPROVAL: 0 }, overdue: 1, runs: 1, clientVisible: 0, supervision: [{ name: "הדס", n: 2 }] },
  guards: { sensitive: 4, doNotDisclose: 2, restricted: 1, clientVisible: 6, aiExcluded: false },
  control: [],
} as unknown as ClientCockpit;

describe("client cockpit screen", () => {
  it("dates every bar of the learning chart, and says its range on hover", () => {
    render(<CockpitView data={data} clientId="c1" />, { wrapper: intlWrapper() });
    expect(screen.getByTestId("learning-dates").textContent).toBe("30.1114.12");
    expect(screen.getByTitle("30.11 עד 13.12: 2 מקורות")).toBeTruthy();
  });

  it("explains a top number on click, and shows what is protected and who supervises", () => {
    render(<CockpitView data={data} clientId="c1" />, { wrapper: intlWrapper() });
    fireEvent.click(screen.getByRole("button", { name: /^5\s*מקורות$/ }));
    const card = screen.getByRole("dialog", { name: "מקורות" });
    expect(card.textContent).toContain("כל פגישה, שיחת וואטסאפ");
    expect(screen.getByRole("link", { name: "למקרא המקורות בתיק" }).getAttribute("href")).toBe("/app/clients/c1/client-file");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("פריטים רגישים").parentElement!.textContent).toContain("4");
    expect(screen.getByText("בפיקוח: הדס 2")).toBeTruthy();
  });

  it("opens what a count stands for: the tasks narrowed the same way, the item, the process run", () => {
    render(<CockpitView data={data} clientId="c1" />, { wrapper: intlWrapper() });
    const href = (name: RegExp) => screen.getByRole("link", { name }).getAttribute("href");
    expect(href(/^3 משימות פתוחות$/)).toBe("/app/tasks?clientId=c1&mine=0&view=list");
    expect(href(/ממתינות ללקוח/)).toBe("/app/tasks?clientId=c1&mine=0&view=list&waiting=CLIENT");
    expect(href(/ממתינות לאישור/)).toBe("/app/tasks?clientId=c1&mine=0&view=list&status=PENDING_APPROVAL");
    expect(href(/^1 באיחור$/)).toBe("/app/tasks?clientId=c1&mine=0&view=list&due=overdue");
    expect(href(/דוח רבעוני/)).toBe("/app/important-dates/d1");
    expect(href(/הרצה חודשית/)).toBe("/app/clients/c1/processes/p2");
    expect(href(/שאלה פתוחה/)).toBe("/app/clients/c1?tab=file#client-questions");
  });

  it("draws two close dates one under the other, each with its whole date", () => {
    const close = {
      ...data,
      timeline: [
        { id: "d1", title: "יום ההולדת של רותם", processId: null, at: new Date(2026, 11, 28), lane: "date", offset: 0.07 },
        { id: "d2", title: "חידוש ביטוח המשרד", processId: null, at: new Date(2027, 0, 9), lane: "date", offset: 0.2 },
      ],
    } as unknown as ClientCockpit;
    render(<CockpitView data={close} clientId="c1" />, { wrapper: intlWrapper() });
    const first = screen.getByRole("link", { name: /יום ההולדת של רותם/ });
    const second = screen.getByRole("link", { name: /חידוש ביטוח המשרד/ });
    expect(first.style.top).not.toBe(second.style.top);
    expect(first.lastElementChild!.textContent).toBe("28.12");
    expect(first.lastElementChild!.className).toContain("shrink-0");
  });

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
