import "server-only";
import { listFilesInFolder, removeDriveFile, type DriveFileSummary } from "@/lib/google-drive";

// How long a nightly backup lives in Google Drive.
//
// Until October 2026 the nightly Excel report and database dump were kept
// forever. That made two of Ankora's own commitments untrue: the DPA says
// copies in backups "are deleted in the ordinary backup cycle", and the
// security page says backups are deleted after 35 days. A cycle that never
// ends is not a cycle. This module is what makes both sentences true.
//
// Why 35 days: a month of nightly restore points, plus a margin so a
// problem noticed at the start of a month can still be traced to the
// state at the start of the month before. Neon's own point-in-time
// recovery covers the short window; these files are the longer one.
//
// Two rules keep a retention sweep from becoming the incident:
//
//  1. It runs only for a folder whose upload succeeded tonight. If the
//     nightly backup has been failing, the old files are the only backups
//     there are, and deleting them by age would leave nothing.
//  2. The newest MIN_KEEP files are never deleted, whatever their age.
//     Belt and braces for the same failure: even a sweep that runs after
//     weeks of silence keeps a week of restore points.
//
// And one rule keeps it from touching anything it did not make: it only
// considers files whose name matches the nightly naming pattern. A file
// someone put in the folder by hand is left alone.

export const BACKUP_RETENTION_DAYS = 35;
export const BACKUP_MIN_KEEP = 7;

/// The names sendNightlyDataExport() gives its files. The dump pattern
/// covers the full .json.gz and, since 12.12.2026, the same dump in parts
/// with its manifest (lib/app-domain/backup-dump-parts.ts). Its capture
/// group is the night's date: selectExpiredBackups() keeps and expires a
/// night's files together, so MIN_KEEP still means seven nights and a
/// night is never left with half its parts.
export const NIGHTLY_EXCEL_NAME = /^ankora-נתונים-\d{4}-\d{2}-\d{2}\.xlsx$/;
export const NIGHTLY_DUMP_NAME =
  /^ankora-database-dump-(\d{4}-\d{2}-\d{2})(?:\.json\.gz|\.json\.gz\.part\d{2,}|\.manifest\.json)$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/// Pure: which files in a folder are past retention. Exported for tests.
///
/// Files are counted in groups. When namePattern has a capture group,
/// files whose names capture the same value (the night's date) are one
/// backup: minKeep counts groups, and a group goes only when every file
/// in it is past the cutoff. Without a capture group each file is its own
/// group, which is exactly the old per-file rule.
export function selectExpiredBackups(
  files: DriveFileSummary[],
  now: Date,
  namePattern: RegExp,
  retentionDays: number = BACKUP_RETENTION_DAYS,
  minKeep: number = BACKUP_MIN_KEEP,
): DriveFileSummary[] {
  const cutoff = now.getTime() - retentionDays * DAY_MS;
  const groups = new Map<string, DriveFileSummary[]>();
  for (const f of files) {
    const m = namePattern.exec(f.name);
    if (!m || Number.isNaN(Date.parse(f.createdTime))) continue;
    const key = m[1] ?? `file:${f.id}`;
    const group = groups.get(key);
    if (group) group.push(f);
    else groups.set(key, [f]);
  }
  const newest = (g: DriveFileSummary[]) => Math.max(...g.map((f) => Date.parse(f.createdTime)));
  return [...groups.values()]
    .sort((a, b) => newest(b) - newest(a))
    .slice(minKeep)
    .filter((g) => newest(g) < cutoff)
    .flat();
}

export interface RetentionSweepResult {
  ok: boolean;
  skipped?: string;
  deleted: number;
  trashed: number;
  failed: number;
  error?: string;
}

/// Lists one folder and removes what is past retention. Never throws.
export async function sweepBackupFolder(params: {
  folderId: string;
  namePattern: RegExp;
  uploadSucceededTonight: boolean;
  now: Date;
  /// Defaults are the nightly policy. The weekly code snapshot passes its
  /// own (lib/app-domain/code-backup.ts): keep the newest eight, by count.
  retentionDays?: number;
  minKeep?: number;
}): Promise<RetentionSweepResult> {
  const empty = { deleted: 0, trashed: 0, failed: 0 };
  if (!params.uploadSucceededTonight) {
    return { ok: true, skipped: "tonight's upload failed; keeping every existing backup", ...empty };
  }

  const listed = await listFilesInFolder(params.folderId);
  if (!listed.ok || !listed.files) {
    return { ok: false, error: listed.error ?? "Drive list returned no files array", ...empty };
  }

  const expired = selectExpiredBackups(
    listed.files,
    params.now,
    params.namePattern,
    params.retentionDays ?? BACKUP_RETENTION_DAYS,
    params.minKeep ?? BACKUP_MIN_KEEP,
  );
  const result: RetentionSweepResult = { ok: true, ...empty };
  // One at a time: at most one file ages out per folder per night in steady
  // state, so there is nothing to gain from parallelism and a lot to lose
  // from a burst against Drive's rate limit on the first run, when the whole
  // backlog goes at once.
  for (const file of expired) {
    const removed = await removeDriveFile(file.id);
    if (!removed.ok) {
      result.failed += 1;
      result.ok = false;
      result.error = `${result.failed} of ${expired.length} expired file(s) could not be removed`;
      console.error(`Backup retention: could not remove ${file.name}:`, removed.error);
    } else if (removed.how === "trashed") {
      result.trashed += 1;
    } else {
      result.deleted += 1;
    }
  }
  return result;
}
