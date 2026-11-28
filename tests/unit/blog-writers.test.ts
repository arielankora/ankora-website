import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/adminAuth", () => ({ isRequestAuthorized: vi.fn(async () => false) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitResponse: vi.fn(async () => null) }));

import { agentWriteRefusal, blogWriterForUser, parseBlogWriters } from "@/lib/blog-agent-auth";

// BLOG_WRITERS (28.11.2026): who gets the blog tools on the Ankora MCP, at
// which level. Being signed in to Ankora grants nothing on the blog: no
// entry, no tools.

const RAW = "ariel@ankora.co.il:ariel:publish, Hadas@Ankora.co.il:hadas:draft";

describe("parseBlogWriters", () => {
  it("reads email, person and level, lower-casing the email", () => {
    expect(parseBlogWriters(RAW)).toEqual([
      { email: "ariel@ankora.co.il", person: "ariel", scope: "publish" },
      { email: "hadas@ankora.co.il", person: "hadas", scope: "draft" },
    ]);
  });

  it("drops malformed entries instead of half-trusting them", () => {
    expect(
      parseBlogWriters("not-an-email:ariel:publish,ariel@ankora.co.il:ariel:admin,x@ankora.co.il:nobody:draft,y@ankora.co.il::draft,,")
    ).toEqual([]);
  });

  it("is empty when unset", () => {
    expect(parseBlogWriters(undefined)).toEqual([]);
    expect(parseBlogWriters("")).toEqual([]);
  });
});

describe("blogWriterForUser", () => {
  it("gives a listed person their level and their name as author, in both languages", () => {
    const w = blogWriterForUser({ email: "ariel@ankora.co.il", role: "ADMIN", status: "ACTIVE" }, RAW);
    expect(w).toMatchObject({ kind: "agent", person: "ariel", scope: "publish", author: { he: "אריאל אוטניק", en: "Ariel Utnik" } });
    expect(blogWriterForUser({ email: "HADAS@ankora.co.il", role: "ANKORA_EMPLOYEE" }, RAW)?.scope).toBe("draft");
  });

  it("gives an Ankora user who is not listed nothing", () => {
    expect(blogWriterForUser({ email: "shira@ankora.co.il", role: "ADMIN", status: "ACTIVE" }, RAW)).toBeNull();
    expect(blogWriterForUser({ email: "ariel@ankora.co.il", role: "ADMIN" }, undefined)).toBeNull();
    expect(blogWriterForUser(null, RAW)).toBeNull();
  });

  it("never gives a portal user or an inactive user the blog", () => {
    expect(blogWriterForUser({ email: "ariel@ankora.co.il", role: "CLIENT_USER" }, RAW)).toBeNull();
    expect(blogWriterForUser({ email: "ariel@ankora.co.il", role: "ADMIN", status: "SUSPENDED" }, RAW)).toBeNull();
  });

  it("reads BLOG_WRITERS when no list is passed", () => {
    vi.stubEnv("BLOG_WRITERS", RAW);
    try {
      expect(blogWriterForUser({ email: "ariel@ankora.co.il", role: "ADMIN" })?.scope).toBe("publish");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("holds a draft-level writer to the token rule: no published post, no publishing", () => {
    const hadas = blogWriterForUser({ email: "hadas@ankora.co.il", role: "ANKORA_EMPLOYEE" }, RAW)!;
    expect(agentWriteRefusal(hadas, { requestedDraft: true, existingDraft: false })).not.toBeNull();
    expect(agentWriteRefusal(hadas, { requestedDraft: false })).not.toBeNull();
    expect(agentWriteRefusal(hadas, { requestedDraft: true, existingDraft: true })).toBeNull();
  });
});
