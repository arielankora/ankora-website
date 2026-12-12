import { describe, expect, it, vi } from "vitest";

// 12.12.2026 (Grantor): a process on a rhythm is one recurring date, and
// the overview read only its stored next occurrence. P13, every business
// day, counted as one run in 90 days, and P1 as none once that date went
// stale. The runs now come from the rule, as on the process page.

const m = vi.hoisted(() => ({
  upcomingOfProcess: vi.fn(),
  listProcesses: vi.fn(),
  listImportantDates: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => []) },
    client: { findUnique: vi.fn(async () => ({ aiExcluded: false })) },
    $queryRaw: vi.fn(async () => [{ sensitive: BigInt(0), dnd: BigInt(0), restricted: BigInt(0), visible: BigInt(0) }]),
  },
}));
vi.mock("@/lib/app-domain/client-file-view", () => ({ buildClientFile: vi.fn(async () => ({ clientName: "לקוח", sections: [], legend: [], control: [] })) }));
vi.mock("@/lib/app-domain/client-sources", () => ({ listClientSources: vi.fn(async () => []) }));
vi.mock("@/lib/app-domain/processes", () => ({ listProcesses: m.listProcesses }));
vi.mock("@/lib/app-domain/important-dates", () => ({ listImportantDates: m.listImportantDates }));
vi.mock("@/lib/app-domain/process-rhythm", () => ({ upcomingOfProcess: m.upcomingOfProcess }));

import { buildClientCockpit } from "@/lib/app-domain/client-cockpit";

const proc = (id: string, status = "ACTIVE") => ({ id, code: id.toUpperCase(), title: id, kind: "PROCESS", status, transitionStatus: "WITH_ANKORA", triggerText: null, versions: [], dates: [], approvalPolicyIds: [], lastRunAt: null });
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), opens: "", movedFrom: null }));

describe("the overview's process runs", () => {
  it("counts every run of a rhythm in the next 90 days, and none for a paused process", async () => {
    const now = new Date("2026-12-12T10:00:00Z");
    m.listProcesses.mockResolvedValue([proc("p13"), proc("p1"), proc("p9", "PAUSED")]);
    m.upcomingOfProcess.mockImplementation(async (_a: unknown, id: string) => (id === "p13" ? days("2026-12-13", 100) : [{ date: "2026-12-22", opens: "", movedFrom: null }]));
    m.listImportantDates.mockResolvedValue([
      { id: "d-p1", title: "P1", processId: "p1", source: "MANUAL", nextOccurrenceAt: new Date("2026-12-22T00:00:00Z") },
      { id: "d-1", title: "מילואים", processId: null, source: "MANUAL", nextOccurrenceAt: new Date("2026-12-14T00:00:00Z") },
    ]);

    const r = await buildClientCockpit({ id: "u1" } as never, "c1", now);
    const runs = r.timeline.filter((x) => x.lane === "run");
    expect(runs.filter((x) => x.processId === "p13")).toHaveLength(90);
    expect(runs.filter((x) => x.processId === "p1")).toHaveLength(1);
    expect(m.upcomingOfProcess).not.toHaveBeenCalledWith(expect.anything(), "p9", expect.anything(), expect.anything());
    expect(r.timeline.filter((x) => x.lane === "date").map((x) => x.id)).toEqual(["d-1"]);
    expect(r.processes.find((p) => p.id === "p1")!.next).toEqual(new Date("2026-12-22T00:00:00Z"));
    expect(r.processes.find((p) => p.id === "p9")!.next).toBeNull();
  });
});
