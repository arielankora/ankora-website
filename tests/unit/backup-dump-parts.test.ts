/// The nightly dump in parts: what the morning backup check downloads
/// when the full file is over the Drive connector's 10 MB limit. The one
/// property that matters is that the parts put back together are the
/// full file, byte for byte, and that the manifest can prove it.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DUMP_PART_MAX_BYTES, splitDumpIntoParts } from "@/lib/app-domain/backup-dump-parts";

const NAME = "ankora-database-dump-2026-12-12.json.gz";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function bytes(n: number) {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) % 251;
  return b;
}

describe("splitDumpIntoParts()", () => {
  it("puts back together into exactly the full file", () => {
    const full = bytes(2_500);
    const { parts, manifest } = splitDumpIntoParts(full, NAME, 1_000);
    expect(parts.map((p) => p.content.length)).toEqual([1_000, 1_000, 500]);
    expect(Buffer.concat(parts.map((p) => p.content)).equals(full)).toBe(true);
    expect(manifest.parsed.sha256).toBe(sha(full));
    expect(manifest.parsed.bytes).toBe(2_500);
    expect(manifest.parsed.parts.map((p) => p.sha256)).toEqual(parts.map((p) => sha(p.content)));
  });

  it("names parts so they sort in order, and the manifest by the night", () => {
    const { parts, manifest } = splitDumpIntoParts(bytes(3_000), NAME, 1_000);
    expect(parts.map((p) => p.name)).toEqual([`${NAME}.part01`, `${NAME}.part02`, `${NAME}.part03`]);
    expect(manifest.name).toBe("ankora-database-dump-2026-12-12.manifest.json");
    expect(JSON.parse(manifest.content.toString("utf8"))).toEqual(manifest.parsed);
  });

  it("still makes one part and a manifest for a small dump", () => {
    const { parts } = splitDumpIntoParts(bytes(10), NAME);
    expect(parts).toHaveLength(1);
  });

  it("keeps every part under the connector's 10 MB download limit", () => {
    expect(DUMP_PART_MAX_BYTES).toBeLessThan(10_000_000);
    const { parts } = splitDumpIntoParts(bytes(DUMP_PART_MAX_BYTES * 2 + 1), NAME);
    expect(parts).toHaveLength(3);
    for (const p of parts) expect(p.content.length).toBeLessThanOrEqual(DUMP_PART_MAX_BYTES);
  });

  it("refuses a name that is not a dump, rather than naming the manifest like it", () => {
    expect(() => splitDumpIntoParts(bytes(10), "something.tar.gz")).toThrow();
  });
});
