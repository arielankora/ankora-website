import { beforeEach, describe, expect, it, vi } from "vitest";

// 17.12.2026 (Hadas): "סינון לפי אחראי". list_tasks' `person` no longer
// needs a client: with none, the name is resolved among the colleagues
// who share any of the actor's clients (taskColleagues), the same list
// the tasks screen's "אחראי" dropdown offers. With a client, nothing
// changed: the people who may hold work on that client.

const tasks = vi.hoisted(() => ({
  OPEN_STATUSES: ["OPEN", "IN_PROGRESS"],
  listTasks: vi.fn(),
  assignableUsers: vi.fn(),
  taskColleagues: vi.fn(),
}));

vi.mock("@/lib/app-domain/tasks", () => tasks);
vi.mock("@/lib/app-domain/clients", () => ({ listAccessibleClients: vi.fn() }));
vi.mock("@/lib/app-domain/categories", () => ({ listCategories: vi.fn() }));
vi.mock("@/lib/app-domain/users", () => ({ listUsers: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { lookupAssignee } from "@/lib/mcp/lookup";

const ACTOR = { id: "me", role: "EMPLOYEE" } as never;
const HADAS = { id: "u1", name: "Hadas Vinogura", email: "hadas@example.com" };
const TOM = { id: "u2", name: "Tom Livne", email: "tom@example.com" };

beforeEach(() => {
  vi.clearAllMocks();
  tasks.taskColleagues.mockResolvedValue([HADAS, TOM]);
  tasks.assignableUsers.mockResolvedValue([TOM]);
});

describe("lookupAssignee", () => {
  it("resolves among every colleague who shares a client when no client is given", async () => {
    const result = await lookupAssignee(ACTOR, undefined, "Hadas");
    expect(result).toEqual({ ok: true, value: HADAS });
    expect(tasks.taskColleagues).toHaveBeenCalledWith(ACTOR);
    expect(tasks.assignableUsers).not.toHaveBeenCalled();
  });

  it("keeps to the client's own people when a client is given", async () => {
    const result = await lookupAssignee(ACTOR, "c1", "Hadas");
    expect(result.ok).toBe(false);
    expect(tasks.assignableUsers).toHaveBeenCalledWith(ACTOR, "c1");
    expect(tasks.taskColleagues).not.toHaveBeenCalled();
  });
});
