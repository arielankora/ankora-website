import { describe, expect, it } from "vitest";
import { audioResponse, parseByteRange } from "@/lib/comms/byte-range";

describe("parseByteRange", () => {
  it("serves the whole file with no Range header", () => {
    expect(parseByteRange(null, 100)).toEqual({ kind: "full" });
  });
  it("reads bytes=a-b, bytes=a- and bytes=-n", () => {
    expect(parseByteRange("bytes=10-19", 100)).toEqual({ kind: "partial", start: 10, end: 19 });
    expect(parseByteRange("bytes=50-", 100)).toEqual({ kind: "partial", start: 50, end: 99 });
    expect(parseByteRange("bytes=-10", 100)).toEqual({ kind: "partial", start: 90, end: 99 });
  });
  it("clamps an end past the file", () => {
    expect(parseByteRange("bytes=90-500", 100)).toEqual({ kind: "partial", start: 90, end: 99 });
  });
  it("refuses a start past the file", () => {
    expect(parseByteRange("bytes=100-", 100)).toEqual({ kind: "unsatisfiable" });
  });
  it("serves the whole file for forms it does not read", () => {
    expect(parseByteRange("bytes=0-1,5-6", 100)).toEqual({ kind: "full" });
    expect(parseByteRange("items=0-1", 100)).toEqual({ kind: "full" });
  });
});

describe("audioResponse", () => {
  const bytes = new Uint8Array(Array.from({ length: 100 }, (_, i) => i)).buffer;
  const audio = { bytes, contentType: "audio/mpeg" };

  it("answers 200 with Accept-Ranges for a plain request", async () => {
    const res = audioResponse(new Request("http://x/"), audio);
    expect(res.status).toBe(200);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect((await res.arrayBuffer()).byteLength).toBe(100);
  });
  it("answers 206 with the asked bytes, so the player can seek", async () => {
    const res = audioResponse(new Request("http://x/", { headers: { range: "bytes=40-49" } }), audio);
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 40-49/100");
    expect(res.headers.get("content-length")).toBe("10");
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual([40, 41, 42, 43, 44, 45, 46, 47, 48, 49]);
  });
  it("answers 416 for a range past the file", () => {
    const res = audioResponse(new Request("http://x/", { headers: { range: "bytes=200-" } }), audio);
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */100");
  });
});
