import { describe, expect, it } from "vitest";
import { parentNotFoundNote, pickParentEntity, type ParentCandidate } from "@/lib/entity-parent";

const e = (id: string, name: string, extra: Partial<ParentCandidate> = {}): ParentCandidate => ({ id, name, legalName: null, parentId: null, ...extra });

describe("pickParentEntity", () => {
  it("finds the same name in another case", () => {
    expect(pickParentEntity("rimed ltd", [e("1", "Rimed Ltd")])?.id).toBe("1");
  });

  it("finds a name by its legal name", () => {
    expect(pickParentEntity("רימד בע\"מ", [e("1", "Ltd", { legalName: "רימד בע\"מ" })])?.id).toBe("1");
  });

  it("finds a short name that is part of the one in the file", () => {
    expect(pickParentEntity("RIMED", [e("1", "Rimed Ltd"), e("2", "Elmiko")])?.id).toBe("1");
  });

  it("does not pick when two entities fit", () => {
    expect(pickParentEntity("RIMED", [e("1", "Rimed Ltd"), e("2", "Rimed Europe GmbH")])).toBeNull();
  });

  it("prefers the exact name over a partial one", () => {
    expect(pickParentEntity("Rimed", [e("1", "Rimed"), e("2", "Rimed Europe GmbH")])?.id).toBe("1");
  });

  it("does not treat Inc and Ltd of one name as the same entity", () => {
    expect(pickParentEntity("NUX Inc", [e("1", "NUX Ltd")])).toBeNull();
  });

  it("takes the client's name as the one top entity", () => {
    const file = [e("1", "Ltd"), e("2", "Europe", { parentId: "1" })];
    expect(pickParentEntity("RIMED", file, { name: "RIMED" })?.id).toBe("1");
  });

  it("does not guess the client's entity when two are at the top", () => {
    expect(pickParentEntity("RIMED", [e("1", "Ltd"), e("2", "Holdings")], { name: "RIMED" })).toBeNull();
  });

  it("finds nothing in an empty file", () => {
    expect(pickParentEntity("RIMED", [], { name: "RIMED" })).toBeNull();
  });
});

describe("parentNotFoundNote", () => {
  it("names the parent and what closes the link", () => {
    expect(parentNotFoundNote(" RIMED ")).toBe('ישות האם "RIMED" לא נמצאה בתיק. מוסיפים אותה ומקשרים.');
  });
});
