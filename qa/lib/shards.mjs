// Which checks run where, when a run is split across parallel jobs.
//
// Why this exists, and it is arithmetic rather than taste. The three heavy
// passes are independent of each other but ran serially in one job against
// one database. Measured on run #514 (20.10.2026, level 3):
//
//   integration (Israel)                1319.8s = 22.0 min
//   integration-utc, whole suite        1104.0s = 18.4 min
//   coverage: unit + integration, V8     ~26 min
//   e2e 291.7s · build 56.4s · level 1 ~2 min · a11y 69.6s
//
// About 78 minutes of checks in a row. It overran the job's 45-minute wall
// on 11.10 and again on 18.10, and both runs were labelled "cancelled",
// which reads as a person having stopped them, so two Sundays passed with
// no verdict. #246 raised the wall to 90; the measurement above shows that
// would not have been enough either.
//
// Splitting makes the clock the longest shard rather than the sum.
//
// 20.10.2026, second pass: `integration` is now split further, with vitest's
// own `--shard`. The reason is level 2, not level 3.
//
//   Level 3's critical path is `coverage` at ~29 minutes. Splitting
//   integration there saves nothing on the clock; it only buys headroom for
//   later. Level 2 is the one that pays: it runs every night and gates most
//   pull requests, it has grown from 11 minutes in late September to 34, and
//   `integration` is almost all of it. Three ways takes level 2 from about
//   34 minutes to about 15.
//
// Splitting integration ACROSS JOBS rather than inside one is the only way
// it works: the suite runs `--no-file-parallelism` because its files share a
// database and truncate between tests. A shard with its own Postgres
// container has no one to collide with.
//
// Level 1 is never split. It is two minutes, and four job setups to save one
// would be a worse gate, not a faster one.
//
// 25.10.2026, third pass: `integration-utc` is split three ways too, and the
// reason is a budget rather than a clock.
//
//   Run #574 spent 1188.1s (19.8 min) on the UTC pass, against the 20-minute
//   budget in checks/vitest.mjs. That budget was written in October from a
//   measurement of 18.4 min, and the suite has grown every week since. The
//   margin was twelve seconds.
//
//   Since 20.10 a check that overruns its budget is killed and reported as a
//   blocker, on purpose, so the next weekly hunt would have come back red
//   with no verdict - the exact outcome that cost two Sundays in October,
//   arriving through a different door.
//
//   Raising the budget buys weeks. Splitting buys the same headroom the other
//   heavy passes already have, and this was the last one still running whole.
//   Three ways, not two, for one reason beyond symmetry: at the suite's
//   current rate of growth two shards would be back at the budget by winter.
//
// Level 3's critical path is still `coverage` at ~29 minutes, so this does not
// move the clock. It is not meant to.
//
// 27.10.2026, fourth pass: `coverage` is split three ways, and it is the same
// budget story one week on.
//
//   Run #602 spent 2331.1s (38.9 min) on the coverage pass, against the
//   40-minute budget in checks/coverage.mjs. Two days earlier, on #583, it was
//   29.7. The time is spread thin: the heaviest test file is 5% of it and the
//   ten heaviest are a third, so there is no one file to move out. It has to
//   be divided by files, like the other two passes.
//
//   This split has a catch the others do not. A coverage floor is a statement
//   about the whole suite: a function that only the second third of the files
//   calls is "never run" as far as the first third can tell. So the shards do
//   not judge. Each one keeps its raw coverage-final.json in its artefact, and
//   qa/merge.mjs adds the three up and compares the sum with the floor, once.
//
//   Measured shares of #602's files under vitest's own `--shard`: about 12.4,
//   14.4 and 12.0 minutes. Level 3's critical path becomes `main` again.

// 12.11.2026, fifth pass: `integration` is split four ways, the same budget
// story as 25.10 and 27.10, on the Israel pass this time.
//
//   integration-3 ran 954s on main (#819, 11.11) and 1107s, then past the
//   20-minute budget in checks/vitest.mjs, on #468's runs the next morning;
//   its rerun took 924s. The three shards together are 45 to 50 minutes of
//   tests, and vitest's `--shard` divides by files, not by time, so the
//   third that holds the heaviest files (time-entries alone is 133s) sits
//   closest to the budget. Four ways is about 12 minutes a shard. Level 2
//   pays one more job setup for it, about two minutes of runner time.

// 12.11.2026, sixth pass: five ways (approved by Ariel). On four, the
// shard holding the heaviest files still ran 13 to 18 minutes and passed
// the 20-minute budget three times that day on slow runners (#480, #485
// twice), with no test stuck; #486 raised the budget to 30 minutes as a
// stopgap. Five ways is about 10 minutes a shard. The jobs come from
// PLAN below, so the workflow's matrix follows without a change there.

// 22.12.2026, seventh pass: `integration-utc` is split six ways. Two level 3
// runs in a row ended with no verdict on a third of it: utc-3 on #1319
// (20.12) and utc-1 on #1324 (22.12) were stopped at the 30-minute budget,
// and on #1324 the other two took 27 minutes each.
//
//   No test is stuck. The suite is 1,624 tests in 186 files, and a runner
//   does one in 1.4 to 3.8 seconds: on #1324 utc-1 had the fewest tests of
//   the three (491) and was the one that was stopped. At 3.8 seconds, the
//   largest share is 37 minutes three ways, 27 five ways and 21 six ways.

// 30.12.2026, eighth pass: `integration` is split seven ways. The scheduled
// level 2 run of 29.12 (#1370) ended with no verdict on integration-4,
// stopped at the 30-minute budget, and on 30.12 three of the five shards
// took 16 to 17 minutes on a quiet runner (966s, 992s and 1024s on #780).
// The suite grows with every change. Seven ways takes the largest share
// down by about two sevenths, back under the budget on a slow runner. The
// jobs come from PLAN below, so the workflow's matrix follows without a
// change there.

/**
 * Shards that own specific checks, and how a check is divided inside one.
 *
 * `split: [k, n]` is passed to vitest as `--shard=k/n`. A check with no
 * split runs whole in its shard. Everything unclaimed runs in `main`.
 */
export const SHARD_CHECKS = {
  "integration-1": { checks: ["integration"], split: [1, 7] },
  "integration-2": { checks: ["integration"], split: [2, 7] },
  "integration-3": { checks: ["integration"], split: [3, 7] },
  "integration-4": { checks: ["integration"], split: [4, 7] },
  "integration-5": { checks: ["integration"], split: [5, 7] },
  "integration-6": { checks: ["integration"], split: [6, 7] },
  "integration-7": { checks: ["integration"], split: [7, 7] },
  "utc-1": { checks: ["integration-utc"], split: [1, 6] },
  "utc-2": { checks: ["integration-utc"], split: [2, 6] },
  "utc-3": { checks: ["integration-utc"], split: [3, 6] },
  "utc-4": { checks: ["integration-utc"], split: [4, 6] },
  "utc-5": { checks: ["integration-utc"], split: [5, 6] },
  "utc-6": { checks: ["integration-utc"], split: [6, 6] },
  "coverage-1": { checks: ["coverage"], split: [1, 3] },
  "coverage-2": { checks: ["coverage"], split: [2, 3] },
  "coverage-3": { checks: ["coverage"], split: [3, 3] },
  // The full iPhone audit (checks/iphone.mjs): about 12 minutes of WebKit on its own, and the
  // only shard that installs WebKit (.github/workflows/qa.yml).
  iphone: { checks: ["iphone"] },
};

export const MAIN_SHARD = "main";

/**
 * Which shards each level runs as parallel jobs. `null` means one job.
 *
 * A check whose owning shard is not in this level's list falls back to
 * `main`, so level 2 still runs `integration-utc` (its twelve date-sensitive
 * files, about four minutes) without paying a job setup for it.
 */
export const PLAN = {
  1: null,
  2: [MAIN_SHARD, "integration-1", "integration-2", "integration-3", "integration-4", "integration-5", "integration-6", "integration-7"],
  3: [MAIN_SHARD, "integration-1", "integration-2", "integration-3", "integration-4", "integration-5", "integration-6", "integration-7", "utc-1", "utc-2", "utc-3", "utc-4", "utc-5", "utc-6", "coverage-1", "coverage-2", "coverage-3", "iphone"],
};

/** The shard names for a level, or null when that level runs as one job. */
export function shardsFor(level) {
  return PLAN[level] ?? null;
}

/**
 * Checks every shard runs, whatever else it owns.
 *
 * `preflight` is not really a check. It is what fills `capabilities` in
 * checks/preflight.mjs, and every `skipIf` in the runner consults that
 * object. A shard that does not run it sees a machine with no database, no
 * browser and no Prisma client, skips everything it owns, and finishes green
 * in under a second.
 *
 * Measured, not feared: the first sharded run (#508, 20.10.2026) had `utc`,
 * `integration` and `coverage` all report success with "Run QA" at 0 seconds.
 * Three quarters of the weekly hunt did not happen and nothing was red.
 */
export const ALWAYS = ["preflight"];

/**
 * id -> every shard that claims it.
 *
 * A set, not a single owner, and that distinction is the whole point of the
 * second pass: `integration` is claimed by three shards at once. An earlier
 * draft of this file keyed one shard per id, so the map kept whichever came
 * last and `integration-1` and `integration-2` owned nothing. They would
 * have started, run preflight, found nothing of their own to do and exited.
 * The guard in qa/run.mjs would have caught it on the first CI run; the map
 * should not need the guard.
 */
const OWNERS = new Map();
for (const [shard, spec] of Object.entries(SHARD_CHECKS)) {
  for (const id of spec.checks) {
    if (!OWNERS.has(id)) OWNERS.set(id, []);
    OWNERS.get(id).push(shard);
  }
}

/** The shards that run a check at this level. Empty means it falls to main. */
function activeOwners(id, level) {
  const owners = OWNERS.get(id);
  if (!owners) return [];
  const plan = shardsFor(level);
  return plan ? owners.filter((o) => plan.includes(o)) : owners;
}

/**
 * The first shard that runs this check at this level, for messages only.
 *
 * Unclaimed ids, and ids whose owners this level does not run, belong to
 * `main`. A check must land somewhere: one that falls out of the plan is a
 * check that silently stops running, which is the failure this file exists
 * to prevent.
 */
export function shardOf(id, level = 3) {
  return activeOwners(id, level)[0] ?? MAIN_SHARD;
}

/**
 * Should this check run in this shard?
 *
 * A null/empty shard means "not sharded": one job runs everything, which is
 * what level 1 and every local run do.
 */
export function inShard(id, shard, level = 3) {
  if (!shard) return true;
  if (ALWAYS.includes(id)) return true;
  const active = activeOwners(id, level);
  if (active.length === 0) return shard === MAIN_SHARD;
  return active.includes(shard);
}

/** `[k, n]` for `--shard=k/n`, or null when this shard runs its check whole. */
export function splitFor(shard) {
  return SHARD_CHECKS[shard]?.split ?? null;
}

/** The checks a shard is responsible for, for the merge to verify against. */
export function checksOwnedBy(shard) {
  return SHARD_CHECKS[shard]?.checks ?? [];
}

export function isShard(name) {
  return name === MAIN_SHARD || Object.hasOwn(SHARD_CHECKS, name);
}

/** Every check id this file claims, so a static check can verify they exist. */
export function claimedCheckIds() {
  return [...new Set(Object.values(SHARD_CHECKS).flatMap((s) => s.checks))];
}
