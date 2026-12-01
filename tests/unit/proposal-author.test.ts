import { describe, expect, it } from "vitest";
import { contactSelfReported, proposalAuthorCode } from "@/lib/proposal-author";

// 1.12.2026: whether a contact wrote the source of a proposal about them,
// for measuring HIGH contact updates written by someone else.

const dana = { emails: ["dana@grantor.co.il"], phones: ["+972542222222"] };
const update = { target: "CONTACT", targetId: "c1" };

describe("contactSelfReported", () => {
  it("is true when the contact wrote: an address of theirs, in any case, or their phone however written", () => {
    expect(contactSelfReported(update, { emails: ["anna@ankora.co.il", "Dana@Grantor.co.il "], phones: [] }, dana)).toBe(true);
    expect(contactSelfReported(update, { emails: [], phones: ["054-2222222"] }, dana)).toBe(true);
  });

  it("is false when the authors are known and the contact is not one of them", () => {
    expect(contactSelfReported(update, { emails: ["nadav@grantor.co.il", "anna@ankora.co.il"], phones: [] }, dana)).toBe(false);
    expect(contactSelfReported(update, { emails: [], phones: ["+972501111111"] }, dana)).toBe(false);
    // Only Ankora's side wrote in the stretch.
    expect(contactSelfReported(update, { emails: [], phones: [] }, dana)).toBe(false);
    // A contact with no address in the file cannot be matched.
    expect(contactSelfReported(update, { emails: ["dana@grantor.co.il"], phones: [] }, { emails: [], phones: [] })).toBe(false);
  });

  it("is null when unknown: no authors, not a contact, no target, or the contact not found", () => {
    expect(contactSelfReported(update, null, dana)).toBeNull();
    expect(contactSelfReported({ target: "FACT", targetId: "f1" }, { emails: ["dana@grantor.co.il"], phones: [] }, dana)).toBeNull();
    expect(contactSelfReported({ target: "CONTACT", targetId: null }, { emails: ["dana@grantor.co.il"], phones: [] }, dana)).toBeNull();
    expect(contactSelfReported(update, { emails: ["dana@grantor.co.il"], phones: [] }, undefined)).toBeNull();
  });
});

describe("proposalAuthorCode", () => {
  it("keeps someone else apart from unknown", () => {
    expect(proposalAuthorCode(true)).toBe("SELF");
    expect(proposalAuthorCode(false)).toBe("OTHER");
    expect(proposalAuthorCode(null)).toBeNull();
    expect(proposalAuthorCode(undefined)).toBeNull();
  });
});
