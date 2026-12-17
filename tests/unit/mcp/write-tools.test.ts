import { beforeEach, describe, expect, it, vi } from "vitest";

// Phase 13/14 (MCP server, docs/adr/0005) - the write surface.
//
// Why this file exists: `start_timer`, `create_time_entry`,
// `stop_timer` and `update_timer_note` are the only way into Ankora's
// data that does not go through a browser, and the caller on the other
// end is a language model. The QA capability scan flagged all four as
// having no test that named them at all.
//
// The failure mode that matters is not a crash. It is time booked
// against the wrong client, or against the wrong person, or on the
// wrong day - each of which is plausible, silent, and discovered a
// month later when an invoice is wrong. So every assertion below is
// about one of exactly three properties:
//
//   1. Identity comes from the verified token, never from a tool
//      argument. A model that says `user: "someone else"` gets nowhere.
//   2. A name that does not resolve to exactly one record writes
//      NOTHING. Refusing is the correct behaviour; guessing is not.
//   3. Wall-clock input is interpreted in Ankora's timezone, the same
//      as the manual-entry form, so the same input through either path
//      lands on the same instant.
//
// The domain layer is mocked here on purpose. What is under test is the
// tool surface's own decisions - resolve, refuse, delegate - not the
// behaviour of `startTimer`, which has its own tests.

const domain = vi.hoisted(() => ({
  startTimer: vi.fn(),
  stopTimer: vi.fn(),
  getActiveTimers: vi.fn(),
  updateActiveTimerNote: vi.fn(),
  createManualEntry: vi.fn(),
  listMyTimeEntries: vi.fn(),
  listTimeEntriesForAdmin: vi.fn(),
  combineWallClockTime: vi.fn(),
  closedBankForStoppedEntry: vi.fn(async (): Promise<unknown> => null),
  moveEntryIntoOpenBank: vi.fn(),
}));

const lookup = vi.hoisted(() => ({
  lookupClient: vi.fn(),
  lookupCategory: vi.fn(),
  autoPickCategory: vi.fn(async (): Promise<unknown> => null),
  taskCategoryInfo: vi.fn(async (): Promise<unknown> => null),
  usableCategoryById: vi.fn(async (): Promise<unknown> => null),
  lookupTeamMember: vi.fn(),
  // Phase 16 (tasks). These two are separate from lookupTeamMember on
  // purpose - see lib/mcp/lookup.ts on why assigning work is gated more
  // narrowly than reading a colleague's hours.
  lookupAssignee: vi.fn(),
  lookupTask: vi.fn(),
  usableCategories: vi.fn(),
  teamMembers: vi.fn(),
  canSeeOthersTime: vi.fn(() => false),
}));

// listTasks and assignableUsers declare their parameters rather than
// taking none: `vi.fn(async () => [])` types its own `mock.calls` as
// `[]`, so every assertion about what the tool passed would need a cast
// through `unknown` - which is exactly the kind of cast that silently
// stops checking anything.
type TaskFilterArg = {
  clientId?: string;
  assignedToId?: string;
  unassigned?: boolean;
  dueBefore?: Date;
  statusIn?: string[];
};

const tasks = vi.hoisted(() => ({
  listTasks: vi.fn(async (_actor: unknown, _filters: TaskFilterArg = {}) => [] as unknown[]),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  assignableUsers: vi.fn(async (_actor: unknown, _clientId: string) => [] as unknown[]),
  OPEN_STATUSES: ["OPEN", "IN_PROGRESS"],
}));

const auth = vi.hoisted(() => ({ actorFromAuthInfo: vi.fn() }));

// 28.10.2026: "בלי AI" lookups need a database; nothing here is marked.
vi.mock("@/lib/app-domain/ai-exclusion-db", () => ({ aiExcludedTaskIds: vi.fn(async () => new Set()), aiExcludedClientIds: vi.fn(async () => new Set()), isTaskAiExcluded: vi.fn(async () => false), isDocumentAiExcluded: vi.fn(async () => false) }));
vi.mock("@/lib/app-domain/time-entries", () => domain);
vi.mock("@/lib/app-domain/tasks", () => tasks);
vi.mock("@/lib/mcp/lookup", () => lookup);
vi.mock("@/lib/mcp/auth", () => auth);
vi.mock("@/lib/app-domain/clients", () => ({ listAccessibleClients: vi.fn(async () => []) }));
// The decisions module is reached through lib/mcp/task-extra-tools.ts.
// Mocked so importing the tool surface never instantiates Prisma.
vi.mock("@/lib/app-domain/decisions", () => ({ createDecision: vi.fn(), listDecisionsForClient: vi.fn() }));
vi.mock("@/lib/app-auth/permissions", () => ({ assertCan: vi.fn() }));

import { registerAnkoraTools } from "@/lib/mcp/tools";

type Handler = (args: unknown, ctx: unknown) => Promise<{ content: { type: string; text: string }[] }>;

/** A stand-in for McpServer that just records what got registered. */
function collectTools() {
  const tools = new Map<string, { config: Record<string, unknown>; handler: Handler }>();
  registerAnkoraTools({
    registerTool: (name: string, config: Record<string, unknown>, handler: Handler) => {
      tools.set(name, { config, handler });
    },
     
  } as any);
  return tools;
}

const ACTOR = { id: "u-real", name: "Ariel", role: "ANKORA_EMPLOYEE" };
const CTX = { http: { authInfo: { token: "verified" } } };

/** Tool results are JSON in a text block; this is the readable form. */
function payload(result: { content: { type: string; text: string }[] }) {
  const text = result.content.map((c) => c.text).join("");
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

let tools: ReturnType<typeof collectTools>;

beforeEach(() => {
  vi.clearAllMocks();
  auth.actorFromAuthInfo.mockReturnValue(ACTOR);
  lookup.canSeeOthersTime.mockReturnValue(false);
  domain.combineWallClockTime.mockImplementation(
    (date: string, time: string) => new Date(`${date}T${time}:00+03:00`),
  );
  tools = collectTools();
});

describe("the write surface is registered at all", () => {
  it("registers every write tool the annotations file declares", () => {
    for (const name of ["start_timer", "stop_timer", "update_timer_note", "create_time_entry"]) {
      expect(tools.has(name), name).toBe(true);
    }
  });

  it("marks each of them as a write, so a client asks before calling", () => {
    for (const name of ["start_timer", "stop_timer", "update_timer_note", "create_time_entry"]) {
      const ann = tools.get(name)!.config.annotations as { readOnlyHint?: boolean };
      expect(ann.readOnlyHint, name).toBe(false);
    }
  });
});

describe("start_timer", () => {
  it("books against the resolved client and records that it came from MCP", async () => {
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c1", name: "Globex" } });
    lookup.lookupCategory.mockResolvedValue({ ok: true, value: { id: "cat1", name: "Development" } });
    domain.startTimer.mockResolvedValue({ id: "e1", startAt: new Date("2026-09-20T09:00:00Z") });

    const out = payload(
      await tools.get("start_timer")!.handler({ client: "Globex", category: "Development", note: "x" }, CTX),
    );

    expect(out.started).toBe(true);
    expect(domain.startTimer).toHaveBeenCalledWith(ACTOR, {
      clientId: "c1",
      categoryId: "cat1",
      note: "x",
      // Phase 16: an explicit null, not an absent key. A timer started
      // without naming a task must clear the link rather than leave it
      // to whatever the domain layer defaults to.
      taskId: null,
      createdVia: "MCP",
      // Parallel timers: never confirmed on the model's first attempt.
      confirmParallel: false,
    });
  });

  it("does not start a second timer the user has not agreed to, and says how to ask", async () => {
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c2", name: "Initech" } });
    lookup.lookupCategory.mockResolvedValue({ ok: true, value: { id: "cat1", name: "Development" } });
    const refusal = Object.assign(new Error("needs confirmation"), {
      name: "ParallelTimerConfirmationRequiredError",
      running: [{ id: "e1", clientId: "c1", clientName: "Globex", startAt: new Date() }],
    });
    domain.startTimer.mockRejectedValue(refusal);

    const out = payload(
      await tools.get("start_timer")!.handler({ client: "Initech", category: "Development" }, CTX),
    );

    expect(out.text).toContain("Globex");
    expect(out.text).toContain("confirmParallel");
    expect(out.text).toMatch(/ask the user/i);
  });

  it("passes the user's yes through only when the model sends it explicitly", async () => {
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c2", name: "Initech" } });
    lookup.lookupCategory.mockResolvedValue({ ok: true, value: { id: "cat1", name: "Development" } });
    domain.startTimer.mockResolvedValue({ id: "e2", startAt: new Date() });

    await tools.get("start_timer")!.handler(
      { client: "Initech", category: "Development", confirmParallel: true },
      CTX,
    );

    expect(domain.startTimer).toHaveBeenCalledWith(ACTOR, expect.objectContaining({ confirmParallel: true }));
  });

  it("writes nothing when the client name does not resolve", async () => {
    lookup.lookupClient.mockResolvedValue({ ok: false, message: "Did you mean Globex or Globex Industries?" });

    const out = payload(
      await tools.get("start_timer")!.handler({ client: "Glob", category: "Development" }, CTX),
    );

    expect(domain.startTimer).not.toHaveBeenCalled();
    expect(out.text).toContain("Globex");
  });

  it("writes nothing when the category does not resolve, even though the client did", async () => {
    // The dangerous near-miss: the client resolved, so a careless
    // implementation could start the timer and then fail on the category.
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c1", name: "Globex" } });
    lookup.lookupCategory.mockResolvedValue({ ok: false, message: "No category by that name for Globex." });

    await tools.get("start_timer")!.handler({ client: "Globex", category: "Dev?" }, CTX);

    expect(domain.startTimer).not.toHaveBeenCalled();
  });

  it("takes the acting user from the token, not from anything the model sent", async () => {
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c1", name: "Globex" } });
    lookup.lookupCategory.mockResolvedValue({ ok: true, value: { id: "cat1", name: "Development" } });
    domain.startTimer.mockResolvedValue({ id: "e1", startAt: new Date() });

    await tools.get("start_timer")!.handler(
      // A model inventing an actor field is exactly the attempt this guards.
      { client: "Globex", category: "Development", userId: "u-someone-else", user: "Dana" },
      CTX,
    );

    expect(domain.startTimer).toHaveBeenCalledWith(ACTOR, expect.anything());
    expect(lookup.lookupClient).toHaveBeenCalledWith(ACTOR, "Globex");
  });
});

describe("create_time_entry", () => {
  const ARGS = {
    client: "Globex",
    category: "Development",
    date: "2026-09-20",
    start: "09:00",
    end: "11:30",
  };

  beforeEach(() => {
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c1", name: "Globex" } });
    lookup.lookupCategory.mockResolvedValue({ ok: true, value: { id: "cat1", name: "Development" } });
    domain.createManualEntry.mockResolvedValue({
      id: "e9",
      startAt: new Date("2026-09-20T06:00:00Z"),
      endAt: new Date("2026-09-20T08:30:00Z"),
    });
  });

  it("interprets the clock through the same helper the manual-entry form uses", async () => {
    await tools.get("create_time_entry")!.handler(ARGS, CTX);

    // Not `new Date("2026-09-20T09:00")`, which would be read in whatever
    // timezone the server process happens to run in (UTC on Vercel) and
    // silently shift every MCP-created entry by two or three hours.
    expect(domain.combineWallClockTime).toHaveBeenCalledWith("2026-09-20", "09:00");
    expect(domain.combineWallClockTime).toHaveBeenCalledWith("2026-09-20", "11:30");
    expect(domain.createManualEntry).toHaveBeenCalled();
  });

  it("refuses an end that is not after the start, and writes nothing", async () => {
    const out = payload(
      await tools.get("create_time_entry")!.handler({ ...ARGS, start: "11:30", end: "09:00" }, CTX),
    );

    expect(domain.createManualEntry).not.toHaveBeenCalled();
    expect(out.text).toContain("09:00");
  });

  it("refuses a zero-length entry rather than recording an empty one", async () => {
    await tools.get("create_time_entry")!.handler({ ...ARGS, start: "09:00", end: "09:00" }, CTX);
    expect(domain.createManualEntry).not.toHaveBeenCalled();
  });

  it("writes nothing when the client does not resolve", async () => {
    lookup.lookupClient.mockResolvedValue({ ok: false, message: "ambiguous" });
    await tools.get("create_time_entry")!.handler(ARGS, CTX);
    expect(domain.createManualEntry).not.toHaveBeenCalled();
  });

  // 8.11.2026: time that overlaps another client, as the manual-entry form
  // has allowed since Phase 12. The domain decides the rule; what is under
  // test is that the tool asks first and never widens what the user agreed to.
  function overlapError(sameClient: boolean) {
    return Object.assign(new Error("This time range overlaps an existing entry."), {
      name: "OverlapError",
      sameClient,
      conflicting: {
        startAt: new Date("2026-09-20T05:59:00Z"),
        endAt: new Date("2026-09-20T07:51:00Z"),
        client: { name: sameClient ? "Globex" : "Initech" },
        category: { name: "Support" },
      },
    });
  }

  it("asks before recording time that overlaps another client, and writes nothing", async () => {
    domain.createManualEntry.mockRejectedValueOnce(overlapError(false));

    const out = payload(await tools.get("create_time_entry")!.handler(ARGS, CTX));

    expect(domain.createManualEntry).toHaveBeenCalledTimes(1);
    expect(domain.createManualEntry.mock.calls[0][2]).toMatchObject({ allowOverlapOverride: false });
    expect(out.text).toContain("Initech");
    expect(out.text).toContain("08:59-10:51");
    expect(out.text).toContain("confirmParallel: true");
  });

  it("records it in parallel once the user agreed", async () => {
    domain.createManualEntry.mockRejectedValueOnce(overlapError(false));

    const out = payload(
      await tools.get("create_time_entry")!.handler({ ...ARGS, confirmParallel: true }, CTX),
    );

    expect(domain.createManualEntry).toHaveBeenCalledTimes(2);
    expect(domain.createManualEntry.mock.calls[1][2]).toMatchObject({ allowOverlapOverride: true, createdVia: "MCP" });
    expect(out.created).toBe(true);
    expect(out.parallel).toBe(true);
    expect(out.parallelWith).toMatchObject({ client: "Initech", start: "08:59", end: "10:51" });
  });

  it("never overrides a same-client overlap, even with confirmParallel", async () => {
    domain.createManualEntry.mockRejectedValueOnce(overlapError(true));

    const out = payload(
      await tools.get("create_time_entry")!.handler({ ...ARGS, confirmParallel: true }, CTX),
    );

    expect(domain.createManualEntry).toHaveBeenCalledTimes(1);
    expect(out.text).toContain("Do not retry with confirmParallel");
  });

  it("tries without the override first even when confirmParallel is already set", async () => {
    const out = payload(
      await tools.get("create_time_entry")!.handler({ ...ARGS, confirmParallel: true }, CTX),
    );

    expect(domain.createManualEntry).toHaveBeenCalledTimes(1);
    expect(domain.createManualEntry.mock.calls[0][2]).toMatchObject({ allowOverlapOverride: false });
    expect(out.created).toBe(true);
    expect(out.parallel).toBeUndefined();
  });

  // 9.12.2026: a manager records time in another employee's name.
  it("asks before recording time for another employee, and writes nothing", async () => {
    lookup.lookupTeamMember.mockResolvedValue({ ok: true, value: { id: "u-paco", name: "Paco" } });

    const out = payload(await tools.get("create_time_entry")!.handler({ ...ARGS, employee: "Paco", note: "Calls" }, CTX));

    expect(lookup.lookupTeamMember).toHaveBeenCalledWith(ACTOR, "Paco");
    expect(domain.createManualEntry).not.toHaveBeenCalled();
    expect(out.text).toContain("Paco");
    expect(out.text).toContain("2026-09-20, 09:00-11:30");
    expect(out.text).toContain("confirmOtherEmployee: true");
  });

  it("records it in the employee's name once the user confirmed", async () => {
    lookup.lookupTeamMember.mockResolvedValue({ ok: true, value: { id: "u-paco", name: "Paco" } });

    const out = payload(
      await tools.get("create_time_entry")!.handler({ ...ARGS, employee: "Paco", note: "Calls", confirmOtherEmployee: true }, CTX),
    );

    expect(domain.createManualEntry).toHaveBeenCalledWith(ACTOR, "u-paco", expect.objectContaining({ clientId: "c1", createdVia: "MCP" }));
    expect(out.created).toBe(true);
    expect(out.employee).toBe("Paco");
  });

  it("refuses an employee without the permission, and writes nothing", async () => {
    lookup.lookupTeamMember.mockRejectedValue(Object.assign(new Error("forbidden"), { name: "ForbiddenError" }));

    await tools.get("create_time_entry")!.handler({ ...ARGS, employee: "Paco", confirmOtherEmployee: true }, CTX);

    expect(domain.createManualEntry).not.toHaveBeenCalled();
  });

  it("needs no confirmation when the employee named is the user", async () => {
    lookup.lookupTeamMember.mockResolvedValue({ ok: true, value: { id: ACTOR.id, name: ACTOR.name } });

    const out = payload(await tools.get("create_time_entry")!.handler({ ...ARGS, employee: "Ariel" }, CTX));

    expect(domain.createManualEntry).toHaveBeenCalledWith(ACTOR, ACTOR.id, expect.anything());
    expect(out.employee).toBeUndefined();
  });

  it("requires a date and a clock shape the model cannot improvise around", () => {
    const schema = tools.get("create_time_entry")!.config.inputSchema as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ ...ARGS, date: "20/09/2026" }).success).toBe(false);
    expect(schema.safeParse({ ...ARGS, start: "9am" }).success).toBe(false);
    expect(schema.safeParse(ARGS).success).toBe(true);
  });
});

const RUNNING_GLOBEX = { id: "e5", clientId: "c1", client: { name: "Globex" } };
const RUNNING_INITECH = { id: "e6", clientId: "c2", client: { name: "Initech" } };

describe("update_timer_note", () => {
  it("updates the note on the running timer without stopping it", async () => {
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX]);

    const out = payload(await tools.get("update_timer_note")!.handler({ note: "refactor" }, CTX));

    expect(domain.updateActiveTimerNote).toHaveBeenCalledWith(ACTOR, "e5", "refactor");
    expect(domain.stopTimer).not.toHaveBeenCalled();
    expect(out.updated).toBe(true);
  });

  it("says so plainly when no timer is running, instead of writing something", async () => {
    domain.getActiveTimers.mockResolvedValue([]);

    const out = payload(await tools.get("update_timer_note")!.handler({ note: "refactor" }, CTX));

    expect(domain.updateActiveTimerNote).not.toHaveBeenCalled();
    expect(out.text).toMatch(/no timer/i);
  });

  it("looks up the running timer for the token's user, not an arbitrary id", async () => {
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX]);
    await tools.get("update_timer_note")!.handler({ note: "x", entryId: "e-someone-else" }, CTX);
    expect(domain.getActiveTimers).toHaveBeenCalledWith(ACTOR.id);
    expect(domain.updateActiveTimerNote).toHaveBeenCalledWith(ACTOR, "e5", "x");
  });

  it("with two timers running and no client named, writes nothing and lists them", async () => {
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX, RUNNING_INITECH]);

    const out = payload(await tools.get("update_timer_note")!.handler({ note: "x" }, CTX));

    expect(domain.updateActiveTimerNote).not.toHaveBeenCalled();
    expect(out.text).toContain("Globex");
    expect(out.text).toContain("Initech");
  });

  it("with two timers running, writes to the one whose client was named", async () => {
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX, RUNNING_INITECH]);
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c2", name: "Initech" } });

    await tools.get("update_timer_note")!.handler({ note: "x", client: "Initech" }, CTX);

    expect(domain.updateActiveTimerNote).toHaveBeenCalledWith(ACTOR, "e6", "x");
  });
});

describe("stop_timer", () => {
  it("stops the only running timer without needing a client", async () => {
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX]);
    domain.stopTimer.mockResolvedValue({ id: "e5", actualSeconds: 600, billableSeconds: 900 });

    const out = payload(await tools.get("stop_timer")!.handler({}, CTX));

    expect(domain.stopTimer).toHaveBeenCalledWith(ACTOR, "e5", undefined);
    expect(out.stopped).toBe(true);
  });

  it("with two timers running and no client named, stops nothing", async () => {
    // The one that matters: guessing here books one client's time with
    // the wrong end, silently.
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX, RUNNING_INITECH]);

    const out = payload(await tools.get("stop_timer")!.handler({}, CTX));

    expect(domain.stopTimer).not.toHaveBeenCalled();
    expect(out.text).toMatch(/nothing was changed/i);
    expect(out.text).toContain("client");
  });

  it("with two timers running, stops the one whose client was named", async () => {
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX, RUNNING_INITECH]);
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c2", name: "Initech" } });
    domain.stopTimer.mockResolvedValue({ id: "e6", actualSeconds: 60, billableSeconds: 60 });

    await tools.get("stop_timer")!.handler({ client: "Initech" }, CTX);

    expect(domain.stopTimer).toHaveBeenCalledWith(ACTOR, "e6", undefined);
  });

  it("stops nothing when the named client has no running timer", async () => {
    domain.getActiveTimers.mockResolvedValue([RUNNING_GLOBEX]);
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c9", name: "Umbrella" } });

    const out = payload(await tools.get("stop_timer")!.handler({ client: "Umbrella" }, CTX));

    expect(domain.stopTimer).not.toHaveBeenCalled();
    expect(out.text).toContain("Umbrella");
  });
});

describe("failures do not leak internals to the model", () => {
  it("turns a thrown domain error into a tool failure rather than a stack trace", async () => {
    lookup.lookupClient.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const out = payload(
      await tools.get("start_timer")!.handler({ client: "Globex", category: "Development" }, CTX),
    );

    const text = JSON.stringify(out);
    expect(text).not.toContain("10.0.0.5");
    expect(domain.startTimer).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------- Phase 16: tasks
//
// The same three properties as above, asked of the task surface. The one
// that is new here is assignment: a task filed against a colleague who
// cannot see the client is a silent dead letter, so "refuse rather than
// guess" has to hold for the assignee as well as for the client.

describe("create_task", () => {
  beforeEach(() => {
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c1", name: "Globex" } });
    tasks.createTask.mockResolvedValue({ id: "t1", title: "Send the report", status: "OPEN" });
  });

  it("opens the task on the resolved client, unassigned and undated by default", async () => {
    const out = payload(
      await tools.get("create_task")!.handler({ client: "Globex", title: "Send the report" }, CTX),
    );

    expect(out.created).toBe(true);
    expect(tasks.createTask).toHaveBeenCalledWith(ACTOR, {
      clientId: "c1",
      categoryId: null,
      title: "Send the report",
      // Tasks phase 1: both are passed on every call, so that omitting
      // one in the tool cannot silently mean something different from
      // clearing it. `priority` undefined lets createTask apply NORMAL.
      description: null,
      priority: undefined,
      assignedToId: null,
      // NUX handover pass: supervision and portal visibility are passed
      // explicitly too, off by default. A task nobody asked to show the
      // client must never land on their portal by omission.
      supervisorId: null,
      requiresApproval: false,
      clientVisible: false,
      clientTitle: null,
      dueDate: null,
    });
  });

  it("writes nothing when the client does not resolve", async () => {
    lookup.lookupClient.mockResolvedValue({ ok: false, message: "Did you mean Globex Industries?" });
    await tools.get("create_task")!.handler({ client: "Glob", title: "x" }, CTX);
    expect(tasks.createTask).not.toHaveBeenCalled();
  });

  it("writes nothing when the assignee does not resolve, even though the client did", async () => {
    // The near-miss that matters: creating the task anyway and dropping
    // the assignee would look like success and lose the instruction.
    lookup.lookupAssignee.mockResolvedValue({ ok: false, message: "Two people match Dana." });

    const out = payload(
      await tools.get("create_task")!.handler(
        { client: "Globex", title: "x", assignTo: "Dana" },
        CTX,
      ),
    );

    expect(tasks.createTask).not.toHaveBeenCalled();
    expect(out.text).toContain("Dana");
  });

  it("resolves the assignee against the task's own client, not globally", async () => {
    lookup.lookupAssignee.mockResolvedValue({ ok: true, value: { id: "u2", name: "Dana" } });
    await tools.get("create_task")!.handler({ client: "Globex", title: "x", assignTo: "Dana" }, CTX);
    expect(lookup.lookupAssignee).toHaveBeenCalledWith(ACTOR, "c1", "Dana");
    // Never the admin-only roster lookup - that one asserts a permission
    // most employees do not hold, which would make assignment admin-only.
    expect(lookup.lookupTeamMember).not.toHaveBeenCalled();
  });

  it("stores a due date at the end of that day, not its start", async () => {
    await tools.get("create_task")!.handler({ client: "Globex", title: "x", due: "2026-09-24" }, CTX);

    const { dueDate } = tasks.createTask.mock.calls[0][1] as { dueDate: Date };
    // 23:59 Asia/Jerusalem on the 24th, i.e. still the 24th locally. If
    // this were the START of the day, every task due today would read as
    // overdue from one minute past midnight.
    expect(dueDate.toISOString()).toBe("2026-09-24T20:59:00.000Z");
  });

  it("rejects a due date the model made up a format for", () => {
    const schema = tools.get("create_task")!.config.inputSchema as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ client: "Globex", title: "x", due: "24/09/2026" }).success).toBe(false);
    expect(schema.safeParse({ client: "Globex", title: "x", due: "2026-09-24" }).success).toBe(true);
  });

  it("takes the acting user from the token, not from anything the model sent", async () => {
    await tools.get("create_task")!.handler(
      { client: "Globex", title: "x", userId: "u-someone-else", createdBy: "Dana" },
      CTX,
    );
    expect(tasks.createTask).toHaveBeenCalledWith(ACTOR, expect.anything());
  });
});

describe("update_task", () => {
  beforeEach(() => {
    lookup.lookupTask.mockResolvedValue({
      ok: true,
      value: { id: "t1", name: "Send the report", clientId: "c1", clientName: "Globex" },
    });
    tasks.updateTask.mockResolvedValue({ id: "t1", title: "Send the report", status: "DONE" });
  });

  it("changes only the fields that were passed", async () => {
    await tools.get("update_task")!.handler({ task: "Send the report", status: "DONE" }, CTX);
    expect(tasks.updateTask).toHaveBeenCalledWith(ACTOR, "t1", { status: "DONE" });
  });

  it("writes nothing when the title matches more than one task", async () => {
    // Guessing here would close the wrong piece of work.
    lookup.lookupTask.mockResolvedValue({ ok: false, message: "Two tasks are called that." });

    const out = payload(await tools.get("update_task")!.handler({ task: "report", status: "DONE" }, CTX));

    expect(tasks.updateTask).not.toHaveBeenCalled();
    expect(out.text).toContain("Two tasks");
  });

  it("refuses a patch that says two contradictory things at once", async () => {
    for (const args of [
      { task: "x", assignTo: "Dana", clearAssignee: true },
      { task: "x", due: "2026-09-24", clearDue: true },
    ]) {
      await tools.get("update_task")!.handler(args, CTX);
    }
    expect(tasks.updateTask).not.toHaveBeenCalled();
  });

  it("refuses an empty patch instead of pretending something changed", async () => {
    const out = payload(await tools.get("update_task")!.handler({ task: "Send the report" }, CTX));
    expect(tasks.updateTask).not.toHaveBeenCalled();
    expect(out.text).toMatch(/nothing to change/i);
  });

  it("clears a field with an explicit null, not by omitting it", async () => {
    await tools.get("update_task")!.handler({ task: "x", clearAssignee: true, clearDue: true }, CTX);
    expect(tasks.updateTask).toHaveBeenCalledWith(ACTOR, "t1", { assignedToId: null, dueDate: null });
  });

  it("validates a new assignee against the client the task actually sits on", async () => {
    // Not against the optional `client` argument, which is only a
    // disambiguation hint and is absent here.
    lookup.lookupAssignee.mockResolvedValue({ ok: true, value: { id: "u2", name: "Dana" } });
    await tools.get("update_task")!.handler({ task: "Send the report", assignTo: "Dana" }, CTX);
    expect(lookup.lookupAssignee).toHaveBeenCalledWith(ACTOR, "c1", "Dana");
  });

  it("only looks among unfinished tasks unless asked otherwise", async () => {
    await tools.get("update_task")!.handler({ task: "Send the report", status: "DONE" }, CTX);
    expect(lookup.lookupTask).toHaveBeenCalledWith(ACTOR, "Send the report", {
      clientId: undefined,
      includeClosed: undefined,
    });

    await tools.get("update_task")!.handler(
      { task: "Send the report", status: "OPEN", includeDone: true },
      CTX,
    );
    expect(lookup.lookupTask).toHaveBeenLastCalledWith(ACTOR, "Send the report", {
      clientId: undefined,
      includeClosed: true,
    });
  });
});

describe("list_tasks", () => {
  it("is read-only, so a client may call it without asking first", () => {
    const ann = tools.get("list_tasks")!.config.annotations as { readOnlyHint?: boolean };
    expect(ann.readOnlyHint).toBe(true);
  });

  it("defaults to unfinished tasks", async () => {
    await tools.get("list_tasks")!.handler({}, CTX);
    const [, filters] = tasks.listTasks.mock.calls[0]!;
    expect(filters!.statusIn).toEqual(["OPEN", "IN_PROGRESS"]);
  });

  it("scopes `mine` to the token's user, never to a name the model supplied", async () => {
    await tools.get("list_tasks")!.handler({ mine: true, person: "Dana" }, CTX);
    const [, filters] = tasks.listTasks.mock.calls[0]!;
    expect(filters!.assignedToId).toBe(ACTOR.id);
    expect(lookup.lookupAssignee).not.toHaveBeenCalled();
  });

  // 17.12.2026 (Hadas): a colleague is followed across every client, the
  // same as the tasks screen's "אחראי". The name is resolved among the
  // people who share the actor's clients (lookupAssignee with no client).
  it("filters by colleague across every client when no client is given", async () => {
    lookup.lookupAssignee.mockResolvedValue({ ok: true, value: { id: "u2", name: "Dana" } });
    await tools.get("list_tasks")!.handler({ person: "Dana" }, CTX);
    expect(lookup.lookupAssignee).toHaveBeenCalledWith(ACTOR, undefined, "Dana");
    const [, filters] = tasks.listTasks.mock.calls[0]!;
    expect(filters!.clientId).toBeUndefined();
    expect(filters!.assignedToId).toBe("u2");
  });
});

// ------------------------------------------- Phase 17: the cost of a preamble
//
// In Claude, every tool call is a permission prompt the person has to
// click. A description that says "call list_my_clients first" therefore
// does not just cost a round trip - it spends the user's attention
// before anything they asked for happens. Logging one entry took four
// clicks, and the first three told the model nothing it could not have
// learned by trying the name.
//
// It bought no safety either: every tool resolves names through
// lib/mcp/lookup.ts, which answers a miss with "did you mean X or Y"
// built from what this actor may see. The listing tools are for when
// that fails, or when the user actually asks what exists.
//
// This guards the property, because a helpful-sounding "call X first" is
// exactly the sentence that gets added back.

describe("no tool tells the model to call another one first", () => {
  const PREAMBLE = /\bcall\s+(get_active_timer|list_\w+)\s+first\b|\bcall this before\b|\balways call\b/i;

  it("has no description instructing a routine preamble call", () => {
    for (const [name, { config }] of tools) {
      const description = String(config.description ?? "");
      expect(PREAMBLE.test(description), `${name}: ${description}`).toBe(false);
    }
  });

  it("has no argument description telling the model to go and list first", () => {
    // The same instruction hides well in a per-field `.describe()`.
    for (const [name, { config }] of tools) {
      const schema = config.inputSchema as { shape?: Record<string, { description?: string }> };
      for (const [field, def] of Object.entries(schema.shape ?? {})) {
        const d = String(def?.description ?? "");
        expect(PREAMBLE.test(d), `${name}.${field}: ${d}`).toBe(false);
        // "exactly as <tool> returned it" is the softer form of the same
        // instruction: it implies the model must have called that tool.
        expect(/exactly as list_\w+ returned/i.test(d), `${name}.${field}: ${d}`).toBe(false);
      }
    }
  });

  it("still keeps the listing tools available for when a name does not match", () => {
    for (const name of ["list_my_clients", "list_categories", "list_assignable_people"]) {
      expect(tools.has(name), name).toBe(true);
    }
  });
});

// 15.10.2026 (Ariel): a timer or an entry on a task takes the task's own
// category, so "start a timer on X" needs nothing more.
describe("time against a task takes the task's category", () => {
  const PICK = { id: "cat-bank", name: "בנקאות ותשלומים", basis: "title" as const, confidence: "high" as const };
  const start = (args: Record<string, unknown>) => tools.get("start_timer")!.handler(args, CTX).then(payload);

  beforeEach(() => {
    lookup.lookupClient.mockResolvedValue({ ok: true, value: { id: "c1", name: "Globex" } });
    lookup.lookupTask.mockResolvedValue({ ok: true, value: { id: "t1", name: "העברה לספק", clientId: "c1", clientName: "Globex" } });
    domain.startTimer.mockResolvedValue({ id: "e1", startAt: new Date("2026-10-15T09:00:00Z") });
  });

  it("uses the task's category when none was named", async () => {
    lookup.taskCategoryInfo.mockResolvedValueOnce({ categoryId: "cat-x", parentId: null, title: "העברה לספק", description: null });
    lookup.usableCategoryById.mockResolvedValueOnce({ id: "cat-x", name: "Development" });

    const out = await start({ client: "Globex", task: "העברה לספק" });

    expect(lookup.lookupCategory).not.toHaveBeenCalled();
    expect(domain.startTimer).toHaveBeenCalledWith(ACTOR, expect.objectContaining({ categoryId: "cat-x", taskId: "t1" }));
    expect(out).toMatchObject({ started: true, category: "Development", categoryFrom: "task" });
    expect(tasks.updateTask).not.toHaveBeenCalled();
  });

  it("a named category still wins over the task's", async () => {
    lookup.lookupCategory.mockResolvedValueOnce({ ok: true, value: { id: "cat-named", name: "Named" } });
    const out = await start({ client: "Globex", task: "העברה לספק", category: "Named" });
    expect(lookup.taskCategoryInfo).not.toHaveBeenCalled();
    expect(out).toMatchObject({ category: "Named", categoryFrom: "named" });
  });

  it("picks one for a task that has none, and saves it on the task", async () => {
    lookup.taskCategoryInfo.mockResolvedValueOnce({ categoryId: null, parentId: null, title: "העברה לספק", description: "בנק" });
    lookup.autoPickCategory.mockResolvedValueOnce(PICK);

    const out = await start({ client: "Globex", task: "העברה לספק" });

    expect(lookup.autoPickCategory).toHaveBeenCalledWith(ACTOR, "c1", "העברה לספק\nבנק");
    expect(tasks.updateTask).toHaveBeenCalledWith(ACTOR, "t1", { categoryId: "cat-bank" });
    expect(domain.startTimer).toHaveBeenCalledWith(ACTOR, expect.objectContaining({ categoryId: "cat-bank" }));
    expect(out).toMatchObject({ category: "בנקאות ותשלומים", categoryFrom: "auto", taskCategorySet: true });
    expect(out.categoryNote).toContain("Chosen automatically");
  });

  it("does not overwrite a retired category on the task, but still runs", async () => {
    lookup.taskCategoryInfo.mockResolvedValueOnce({ categoryId: "cat-old", parentId: null, title: "x", description: null });
    lookup.autoPickCategory.mockResolvedValueOnce(PICK);

    const out = await start({ client: "Globex", task: "העברה לספק" });

    expect(tasks.updateTask).not.toHaveBeenCalled();
    expect(out).toMatchObject({ started: true, categoryFrom: "auto" });
    expect(out).not.toHaveProperty("taskCategorySet");
  });

  it("refuses time with neither a category nor a task, and writes nothing", async () => {
    const out = await start({ client: "Globex" });
    expect(domain.startTimer).not.toHaveBeenCalled();
    expect(out.text).toContain("name the task");
  });

  it("create_time_entry follows the same rule", async () => {
    lookup.taskCategoryInfo.mockResolvedValueOnce({ categoryId: "cat-x", parentId: null, title: "x", description: null });
    lookup.usableCategoryById.mockResolvedValueOnce({ id: "cat-x", name: "Development" });
    domain.createManualEntry.mockResolvedValueOnce({
      id: "e9",
      startAt: new Date("2026-10-15T06:00:00Z"),
      endAt: new Date("2026-10-15T07:00:00Z"),
      actualSeconds: 3600,
      billableSeconds: 3600,
    });

    const out = payload(
      await tools.get("create_time_entry")!.handler(
        { client: "Globex", task: "העברה לספק", date: "2026-10-15", start: "09:00", end: "10:00" },
        CTX,
      ),
    );

    expect(domain.createManualEntry).toHaveBeenCalledWith(ACTOR, ACTOR.id, expect.objectContaining({ categoryId: "cat-x", taskId: "t1" }));
    expect(out).toMatchObject({ created: true, category: "Development", categoryFrom: "task" });
  });
});
