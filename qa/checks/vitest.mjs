// Level 1 (unit) / level 2 (integration) - the existing suites, but read
// against a baseline.
//
// The baseline is the point of this file. A suite with three long-standing
// red tests trains everyone to skim past red, and the fourth failure - the
// real one - goes unnoticed. `qa/baseline.json` names each accepted failure
// with a reason and the date it was accepted, so a known-red test reports
// as `info` with its age, and *any* failure that is not on that list is a
// blocker. Red means red again.

import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../lib/discover.mjs";
import { sh, tail, timedOutFinding } from "../lib/sh.mjs";
import { finding } from "../lib/report.mjs";

const BASELINE = path.join(ROOT, "qa", "baseline.json");

function baseline() {
  if (!fs.existsSync(BASELINE)) return { knownFailures: [] };
  return JSON.parse(fs.readFileSync(BASELINE, "utf8"));
}

function daysSince(iso) {
  return Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

/// 30 minutes for each integration pass (12.11.2026, approved in the
/// session that hit it). Split four ways, integration-3 runs 13 to 16
/// minutes on a typical runner, because vitest's --shard divides by files
/// and not by time; on a slow runner the same files took about 1.5 times as
/// long and passed 20 minutes three times that day (#480 once, #485 twice),
/// with no test stuck and the same shard at 13 minutes locally. The job's
/// own limit in the workflow is 75 minutes, so this still stops a real hang
/// well inside it. A fifth shard would need a workflow change.
export const INTEGRATION_BUDGET_MS = 30 * 60_000;

async function runSuite(dir, env = {}, extraArgs = [], reportName = path.basename(dir), timeoutMs = 20 * 60_000) {
  const outFile = path.join(ROOT, "qa", "reports", `vitest-${reportName}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const r = await sh(
    "npx",
    [
      "vitest",
      "run",
      dir,
      ...extraArgs,
      // 30.12.2026: the default reporter next to the JSON one. JSON is only
      // written when the run ends, so a suite killed at its budget left no
      // trace of what it was doing: run #52499241164 (29.12) stopped
      // integration-4 at 30 minutes and the log held nothing but the
      // container setup. Healthy runs of the same shard take 11 to 17
      // minutes, so one file hangs now and then, and nothing named it. The
      // default reporter prints each file as it finishes, with its time,
      // and timedOutFinding() already shows the last lines of the output.
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${outFile}`,
    ],
    // 20 minutes, from measurement rather than habit. Run #514 spent 22.0
    // minutes on the whole integration suite and 18.4 on the UTC pass, both
    // against a 15-minute budget that had never once been enforced (see
    // lib/sh.mjs). Sharded three ways a shard is about 8; the UTC pass still
    // runs whole and needs the room.
    //
    // 12.11.2026: the integration passes get INTEGRATION_BUDGET_MS instead
    // (see there).
    { env, timeoutMs },
  );
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(outFile, "utf8"));
  } catch {
    /* fall through to raw-output handling below */
  }
  return { r, parsed };
}

function analyse(parsed, r, suiteName) {
  const known = baseline().knownFailures ?? [];

  // A run that was stopped is not a run that reported. Before 20.10.2026 the
  // budget never actually stopped anything, so this branch could not be
  // reached; now that it can, a killed suite must not be read through a
  // report file that may be stale or half written. See lib/sh.mjs.
  const stopped = timedOutFinding(r, `${suiteName} suite`);
  if (stopped) return [stopped];

  if (!parsed) {
    return r.code === 0
      ? []
      : [finding("blocker", `${suiteName} suite failed and produced no parseable report`, tail(r.all, 25))];
  }

  const failures = [];
  for (const file of parsed.testResults ?? []) {
    // A file that failed before any test in it ran (a throw in beforeAll,
    // an import that breaks) reports its tests as skipped, not failed, and
    // went unseen (3.11.2026: the backup round trip stopped on a
    // foreign-key cycle and read as "2 skipped"). So the file itself is a
    // failure when none of its tests says so.
    const anyFailed = (file.assertionResults ?? []).some((t) => t.status === "failed");
    if (file.status === "failed" && !anyFailed) {
      failures.push({
        name: `${path.relative(ROOT, file.name ?? "")} (the file failed before its tests ran)`,
        file: path.relative(ROOT, file.name ?? ""),
        message: String(file.message ?? "").split("\n").slice(0, 6).join("\n"),
      });
    }
    for (const t of file.assertionResults ?? []) {
      if (t.status !== "failed") continue;
      failures.push({
        name: t.fullName ?? t.title,
        file: path.relative(ROOT, file.name ?? ""),
        message: (t.failureMessages ?? []).join("\n").split("\n").slice(0, 6).join("\n"),
      });
    }
  }

  const out = [];
  const matched = new Set();
  for (const f of failures) {
    // Match on the test NAME, with the file as an extra constraint - never
    // as an alternative. An earlier version used `||` here, which made every
    // failure in a file match the file's FIRST waiver: the other two were
    // then reported as stale on every run, and "stale waiver" is exactly the
    // signal you want to be able to trust when pruning the baseline.
    const entry = known.find(
      (k) => f.name.includes(k.test) && (!k.file || f.file.endsWith(k.file)),
    );
    if (entry) {
      matched.add(entry.test);
      out.push(
        finding("info", `known failure (${daysSince(entry.acceptedOn)}d): ${f.name}`, entry.reason, {
          accepted: entry.acceptedOn,
        }),
      );
    } else {
      out.push(finding("blocker", `NEW failing test: ${f.name}`, `${f.file}\n${f.message}`));
    }
  }

  // A waiver that stopped matching means the test was fixed or renamed -
  // stale waivers are how a baseline quietly becomes a blindfold.
  for (const k of known.filter((k) => k.suite === suiteName && !matched.has(k.test))) {
    out.push(
      finding("minor", `stale waiver: "${k.test}" no longer fails`, `Remove it from qa/baseline.json (accepted ${k.acceptedOn}).`),
    );
  }

  const total = (parsed.numTotalTests ?? 0);
  out.push(finding("info", `${suiteName}: ${total - failures.length}/${total} passing`));
  return out;
}

export async function unit() {
  const { r, parsed } = await runSuite("tests/unit");
  return analyse(parsed, r, "unit");
}

/// The unit suite again, with the process in UTC - the zone Vercel runs
/// production in.
///
/// Added 28.9.2026 after a DST bug shipped in #127. qa.yml pins
/// TZ=Asia/Jerusalem for determinism, and in that zone the broken
/// date code happened to give the right answer: the test that described
/// the bug passed in CI, and main went red the moment anything ran it in
/// UTC. The weekly hunt of 27.9 found a second one of the same shape (the
/// home screen counting "today" from 03:00). A pin that makes CI agree
/// with a laptop in Tel Aviv also makes it disagree with the server,
/// and the server is the one that matters.
///
/// So both runs happen. The Israel one stays: it is how the people using
/// this read the dates, and a test that is only right in UTC is also
/// wrong. The UTC one is the server's view. A failure in only one of the
/// two is a date bug by definition, and it blocks like any other.
///
/// Same baseline, same rules. A known failure accepted for the Israel run
/// is not silently accepted here unless its waiver says `suite: "unit"`
/// and it fails the same way, which is the point.
export async function unitUtc() {
  const { r, parsed } = await runSuite("tests/unit", { TZ: "UTC" }, [], "unit-utc");
  return analyse(parsed, r, "unit (UTC)");
}

function integrationEnv() {
  return {
    DATABASE_URL:
      process.env.QA_DATABASE_URL ??
      process.env.DATABASE_URL ??
      "postgresql://ankora:ankora_dev_only@127.0.0.1:55432/ankora_dev",
  };
}

// --no-file-parallelism is not a performance choice, it is a
// correctness one.
//
// Every file under tests/integration shares ONE database and calls
// resetDb() - a TRUNCATE of every table - in its own beforeEach. Run
// two files at once and one of them truncates the rows the other is
// mid-way through using. The first CI run showed exactly that: 67
// failures, foreign-key violations on creates across a dozen unrelated
// tables, and assertions like "expected 90 to be 150" where rows had
// simply vanished underneath the test.
//
// It reads as 67 broken features. It is one broken assumption. The
// suite has raced itself since it was written; running the files in
// sequence is what makes any of its results mean anything.
/**
 * @param {[number, number] | null} [split] - `[k, n]` for vitest's own
 *   `--shard=k/n`, when this run is one of several jobs sharing the suite.
 *
 * Sharding across JOBS, never inside one: the suite runs
 * `--no-file-parallelism` because its files share a database and truncate
 * between tests. A shard with its own Postgres container has nobody to
 * collide with; a second process against the same database would.
 *
 * The report file carries the shard in its name, so two shards cannot read
 * each other's results if they ever do land on one machine.
 */
/**
 * How many files this shard actually ran, as a finding.
 *
 * A shard that selects none is the failure mode of every split: it
 * finishes in seconds, reports nothing, and is green. vitest does refuse a
 * shard count larger than the file count, but that is its rule, not ours,
 * and it would not catch a selection that quietly narrowed. The number is
 * in the report so a reader can add the shards up and see the whole suite.
 *
 * Shared by both passes rather than written twice. 25.10.2026: the UTC
 * pass is sharded too, and a guard that exists on one of two identical
 * paths is the shape this repo has paid for five times.
 */
function shardFileCount(parsed, split, suiteName) {
  const files = parsed?.testResults?.length ?? null;
  if (split && files === 0) {
    return [
      finding(
        "blocker",
        `${suiteName} shard ${split[0]}/${split[1]} ran no test files`,
        "A shard that selects nothing finishes green having tested nothing. Check the shard count in qa/lib/shards.mjs against the number of files in tests/integration.",
      ),
    ];
  }
  if (files === null) return [];
  return [finding("info", split ? `shard ${split[0]}/${split[1]}: ${files} test file(s)` : `${files} test file(s)`)];
}

export async function integration(split = null) {
  const args = ["--no-file-parallelism"];
  if (split) args.push(`--shard=${split[0]}/${split[1]}`);
  const name = split ? `integration-${split[0]}of${split[1]}` : "integration";
  const { r, parsed } = await runSuite("tests/integration", integrationEnv(), args, name, INTEGRATION_BUDGET_MS);
  const out = analyse(parsed, r, split ? `integration (${split[0]}/${split[1]})` : "integration");
  out.push(...shardFileCount(parsed, split, "integration"));
  return out;
}

/// The files whose code turns an instant into a day, a week, a month or a
/// billing cycle. Chosen 29.9.2026 by what each file exercises, not by
/// name: time entries, hour banks and their batch job, the client portal's
/// periods, adoption and alerts (both count "today"), notification
/// digests, reports, billing, important dates, the backup export and the
/// portal's third phase. A new date-heavy file belongs on this list; the
/// level-3 run covers everything regardless, so a file missing here is
/// caught weekly, not never.
export const DATE_SENSITIVE_INTEGRATION = [
  "time-entries",
  "hour-banks",
  "hour-banks-batch",
  "client-portal",
  "team-adoption",
  "alerts",
  "task-notifications",
  "reports",
  "billing",
  "important-dates",
  "backup-export",
  "portal-phase3",
].map((name) => `tests/integration/${name}.test.ts`);

/// The integration suite again, with the process in UTC, the zone Vercel
/// runs production in. Same reason as unitUtc above, one layer down: the
/// unit run proves the date helpers, this proves the queries that use
/// them return the right rows around midnight and across DST.
///
/// A full second run would add ~11 minutes to every PR gate, so level 2
/// runs the date-sensitive files and level 3 runs all of them. Files run
/// in sequence for the same reason as the Israel run: they share one
/// database and truncate it.
///
/// 25.10.2026: sharded at level 3, like the Israel pass. Run #574 spent
/// 1188.1s here, which is 19.8 minutes against a 20-minute budget set in
/// October from a measurement of 18.4. The margin was twelve seconds, and
/// the suite has grown every week since the budget was written, so the
/// next run would have been a red blocker rather than a slow check. This
/// was the last heavy pass still running whole.
///
/// `split` is null at level 2, where the twelve date-sensitive files take
/// about four minutes and a job setup per shard would cost more than it
/// saves.
export async function integrationUtc(level, split = null) {
  const files = level >= 3 ? ["tests/integration"] : DATE_SENSITIVE_INTEGRATION;
  const missing = files.filter((f) => !fs.existsSync(path.join(ROOT, f)));
  if (missing.length) {
    // A renamed file would otherwise drop out of the UTC run in silence.
    return [finding("blocker", "UTC integration list names a file that does not exist", missing.join("\n"))];
  }
  const [first, ...rest] = files;
  const args = [...rest, "--no-file-parallelism"];
  if (split) args.push(`--shard=${split[0]}/${split[1]}`);
  // The report file carries the shard, so two shards cannot read each
  // other's results if they ever do land on one machine.
  const name = split ? `integration-utc-${split[0]}of${split[1]}` : "integration-utc";
  const { r, parsed } = await runSuite(first, { ...integrationEnv(), TZ: "UTC" }, args, name, INTEGRATION_BUDGET_MS);
  const out = analyse(parsed, r, split ? `integration (UTC, ${split[0]}/${split[1]})` : "integration (UTC)");
  out.push(...shardFileCount(parsed, split, "integration (UTC)"));
  return out;
}
