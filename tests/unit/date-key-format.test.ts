import { describe, expect, it } from "vitest";
import { formatDateKeyLong, formatDateKeyShort } from "@/lib/date-key-format";

describe("date-key-format", () => {
  it("writes the day first", () => {
    expect(formatDateKeyShort("2026-11-03")).toBe("3.11.2026");
    expect(formatDateKeyShort("2026-12-11")).toBe("11.12.2026");
  });

  it("spells the month out, so 3 November cannot read as 11 March", () => {
    expect(formatDateKeyLong("2026-11-03", "he")).toBe("3 בנובמבר 2026");
    expect(formatDateKeyLong("2026-03-11", "he")).toBe("11 במרץ 2026");
    expect(formatDateKeyLong("2026-11-03", "en")).toBe("3 November 2026");
  });

  it("returns null for an empty or invalid key", () => {
    expect(formatDateKeyShort("")).toBeNull();
    expect(formatDateKeyShort(undefined)).toBeNull();
    expect(formatDateKeyShort("03/11/2026")).toBeNull();
    expect(formatDateKeyLong("2026-02-31", "he")).toBeNull();
  });
});
