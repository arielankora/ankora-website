import { beforeEach, describe, expect, it, vi } from "vitest";

// "סמן הכל כנקרא" (29.11.2026): every unread chat the list shows is marked
// on its own number, only where this person may mark it; one chat Unipile
// refuses does not stop the rest, and a 429 stops the run with a count.

const state = vi.hoisted(() => ({
  user: { id: "u-owner", email: "owner@ankora.co.il" },
  full: false,
  calls: [] as Array<{ accountId: string; chatId: string; read: boolean }>,
  failOn: new Map<string, number>(),
  channels: new Map<string, { id: string; accountId: string; ownerUserId: string; excludedViewerIds?: string[] }>(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/app-auth/session", () => ({ requireUser: async () => state.user }));
vi.mock("@/lib/comms/access", () => ({ commsAccess: async () => ({ allowed: true, full: state.full }) }));
vi.mock("@/lib/comms/visibility", () => ({
  blockStateFor: () => "none",
  isExcludedViewer: (channel: { excludedViewerIds?: string[] }, userId: string) => (channel.excludedViewerIds ?? []).includes(userId),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    commsChannel: {
      findUnique: async ({ where }: { where: { id?: string; accountId?: string } }) =>
        where.id ? (state.channels.get(where.id) ?? null) : ([...state.channels.values()].find((c) => c.accountId === where.accountId) ?? null),
    },
  },
}));
vi.mock("@/lib/whatsapp-poc/unipile", () => {
  class UnipileError extends Error {
    constructor(
      message: string,
      readonly status: number | null,
    ) {
      super(message);
    }
  }
  return {
    UnipileError,
    getChat: vi.fn(),
    sendText: vi.fn(),
    readPocConfig: () => ({ apiKey: "key", accountId: null }),
    setReadStatus: async (config: { accountId: string }, chatId: string, read: boolean) => {
      const status = state.failOn.get(chatId);
      if (status !== undefined) throw new UnipileError(`Unipile החזיר שגיאה ${status}.`, status);
      state.calls.push({ accountId: config.accountId, chatId, read });
    },
  };
});

import { markAllChatsReadAction } from "@/app/(product)/app/(authenticated)/whatsapp-poc/actions";

beforeEach(() => {
  state.user = { id: "u-owner", email: "owner@ankora.co.il" };
  state.full = false;
  state.calls = [];
  state.failOn = new Map();
  state.channels = new Map([
    ["ch-mine", { id: "ch-mine", accountId: "acc_mine", ownerUserId: "u-owner" }],
    ["ch-other", { id: "ch-other", accountId: "acc_other", ownerUserId: "u-someone" }],
  ]);
});

describe("markAllChatsReadAction", () => {
  it("marks every chat on the person's own number as read, and skips another's number", async () => {
    const result = await markAllChatsReadAction({
      chats: [
        { chatId: "a@lid", numberKey: "ch-mine" },
        { chatId: "b@g.us", numberKey: "ch-mine" },
        { chatId: "c@lid", numberKey: "ch-other" },
      ],
    });
    expect(result).toEqual({ done: 2, failed: 0, stopped: false });
    expect(state.calls).toEqual([
      { accountId: "acc_mine", chatId: "a@lid", read: true },
      { accountId: "acc_mine", chatId: "b@g.us", read: true },
    ]);
  });

  it("lets a full viewer mark another's number, but not an excluded one", async () => {
    state.full = true;
    state.channels.set("ch-excluded", { id: "ch-excluded", accountId: "acc_x", ownerUserId: "u-someone", excludedViewerIds: ["u-owner"] });
    const result = await markAllChatsReadAction({
      chats: [
        { chatId: "c@lid", numberKey: "ch-other" },
        { chatId: "d@lid", numberKey: "ch-excluded" },
      ],
    });
    expect(result).toEqual({ done: 1, failed: 0, stopped: false });
    expect(state.calls.map((c) => c.accountId)).toEqual(["acc_other"]);
  });

  it("refuses when none of the chats is on a number the person may mark", async () => {
    const result = await markAllChatsReadAction({ chats: [{ chatId: "c@lid", numberKey: "ch-other" }] });
    expect(result.error).toBeTruthy();
    expect(state.calls).toEqual([]);
  });

  it("refuses an empty list in words", async () => {
    const result = await markAllChatsReadAction({ chats: [] });
    expect(result.error).toBeTruthy();
  });

  it("goes on past a chat Unipile refuses, and counts it", async () => {
    state.failOn.set("b@lid", 404);
    const result = await markAllChatsReadAction({
      chats: ["a@lid", "b@lid", "c@lid"].map((chatId) => ({ chatId, numberKey: "ch-mine" })),
    });
    expect(result).toEqual({ done: 2, failed: 1, stopped: false });
  });

  it("stops at a 429 and says how many were marked before it", async () => {
    state.failOn.set("b@lid", 429);
    const result = await markAllChatsReadAction({
      chats: ["a@lid", "b@lid", "c@lid"].map((chatId) => ({ chatId, numberKey: "ch-mine" })),
    });
    expect(result).toEqual({ done: 1, failed: 0, stopped: true });
    expect(state.calls.map((c) => c.chatId)).toEqual(["a@lid"]);
  });

  it("marks at most 100 chats in one click", async () => {
    const chats = Array.from({ length: 130 }, (_, i) => ({ chatId: `${i}@lid`, numberKey: "ch-mine" }));
    const result = await markAllChatsReadAction({ chats });
    expect(result.done).toBe(100);
  });
});
