import { createHash } from "node:crypto";

// The nightly dump, cut into pieces small enough to download through a
// Drive connector, plus a manifest that says how to put them back.
//
// Why this exists (12.12.2026): the morning backup check downloads the
// dump through Google's Drive connector to verify its structure, and that
// connector refuses any file over 10 MB. The dump crossed that line on
// 11.12.2026 and grows about 1% a night, so from then on the check could
// only confirm that a file arrived, not that it restores. Compressing
// harder would buy a month; splitting does not run out.
//
// The full .json.gz is still uploaded on its own, unchanged. It is what
// scripts/restore-from-dump.mjs reads and what the email carries. The
// parts are a second copy of the same bytes, laid out for verification:
// `cat` the parts in order and the result is byte-for-byte the full file,
// which the manifest's sha256 proves.
//
// The manifest is uploaded only after every part is in Drive. A night
// with parts but no manifest is a night the split upload did not finish,
// and the morning check treats it that way.

/// Below the connector's 10 MB limit however that limit is counted
/// (10,000,000 or 10 * 1024 * 1024), with room to spare.
export const DUMP_PART_MAX_BYTES = 8_000_000;

export interface DumpPartsManifest {
  kind: "ankora-nightly-dump-parts";
  version: 1;
  dumpFile: string;
  bytes: number;
  sha256: string;
  partMaxBytes: number;
  parts: { name: string; bytes: number; sha256: string }[];
}

export interface DumpParts {
  parts: { name: string; content: Buffer }[];
  manifest: { name: string; content: Buffer; parsed: DumpPartsManifest };
}

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/// Pure. `dumpFilename` is the full file's name,
/// ankora-database-dump-<date>.json.gz.
export function splitDumpIntoParts(
  dumpGz: Buffer,
  dumpFilename: string,
  partMaxBytes: number = DUMP_PART_MAX_BYTES,
): DumpParts {
  if (partMaxBytes <= 0) throw new Error("partMaxBytes must be positive");
  if (!dumpFilename.endsWith(".json.gz")) throw new Error(`Not a dump file name: ${dumpFilename}`);
  const count = Math.max(1, Math.ceil(dumpGz.length / partMaxBytes));
  const parts = Array.from({ length: count }, (_, i) => ({
    name: `${dumpFilename}.part${String(i + 1).padStart(2, "0")}`,
    content: dumpGz.subarray(i * partMaxBytes, Math.min((i + 1) * partMaxBytes, dumpGz.length)),
  }));
  const parsed: DumpPartsManifest = {
    kind: "ankora-nightly-dump-parts",
    version: 1,
    dumpFile: dumpFilename,
    bytes: dumpGz.length,
    sha256: sha256(dumpGz),
    partMaxBytes,
    parts: parts.map((p) => ({ name: p.name, bytes: p.content.length, sha256: sha256(p.content) })),
  };
  const manifestName = dumpFilename.replace(/\.json\.gz$/, ".manifest.json");
  return {
    parts,
    manifest: { name: manifestName, content: Buffer.from(JSON.stringify(parsed, null, 2)), parsed },
  };
}
