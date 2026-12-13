-- 13.12.2026, stage 5 of extraction quality ("אישור אוטומטי",
-- lib/auto-cells.ts): which cells enter a client file on their own moves
-- from code into data. One row per cell that has a state; a cell with no
-- row is manual. Every move is kept in auto_cell_changes.
CREATE TABLE "auto_cells" (
    "key" TEXT NOT NULL,
    "auto" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "since" TIMESTAMP(3) NOT NULL,
    "trialFrom" TIMESTAMP(3),
    "reason" JSONB,
    "evidenceFrom" TIMESTAMP(3),
    "override" TEXT,
    "overrideById" TEXT,
    "overrideAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auto_cells_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "auto_cell_changes" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "change" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "actorId" TEXT,
    "detail" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auto_cell_changes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "auto_cell_changes_at_idx" ON "auto_cell_changes"("at");
CREATE INDEX "auto_cell_changes_key_at_idx" ON "auto_cell_changes"("key", "at");

-- The cells the static rule made automatic until today, at a high review
-- level (lib/knowledge-proposals.ts, STATIC_AUTO_CELLS; a unit test checks
-- this list against it): a new simple item, and an update of a simple
-- kind, a system or a request type. "מהתחלה": no trial, no history row.
INSERT INTO "auto_cells" ("key", "auto", "source", "since", "updatedAt")
SELECT k, true, 'STATIC', now(), now()
FROM unnest(ARRAY[
  'FACT.NOTE|CREATE|HIGH',
  'FACT.PREFERENCE|CREATE|HIGH',
  'FACT.REQUIREMENT|CREATE|HIGH',
  'FACT.FINANCE|CREATE|HIGH',
  'FACT.LOCATION|CREATE|HIGH',
  'FACT.SCOPE_IN|CREATE|HIGH',
  'FACT.SCOPE_OUT|CREATE|HIGH',
  'FACT.ONE_OFF_DECISION|CREATE|HIGH',
  'CONTACT|CREATE|HIGH',
  'ORGANIZATION|CREATE|HIGH',
  'ENTITY|CREATE|HIGH',
  'FACT.NOTE|CHANGE|HIGH',
  'FACT.PREFERENCE|CHANGE|HIGH',
  'FACT.REQUIREMENT|CHANGE|HIGH',
  'FACT.FINANCE|CHANGE|HIGH',
  'FACT.LOCATION|CHANGE|HIGH',
  'FACT.SCOPE_IN|CHANGE|HIGH',
  'FACT.SCOPE_OUT|CHANGE|HIGH',
  'FACT.ONE_OFF_DECISION|CHANGE|HIGH',
  'CONTACT|CHANGE|HIGH',
  'ORGANIZATION|CHANGE|HIGH',
  'ENTITY|CHANGE|HIGH',
  'SYSTEM|CHANGE|HIGH',
  'REQUEST_TYPE|CHANGE|HIGH'
]) AS k
ON CONFLICT ("key") DO NOTHING;

-- The cells a manager moved on 12.12.2026 (stage 3, the setting
-- knowledge.auto_cells), as they stand: in force, "הועבר", with their own
-- trial counted from when they were moved. Each move, and a move back,
-- is kept as history, so the 14 days of full review stay as they were.
INSERT INTO "auto_cells" ("key", "auto", "source", "since", "trialFrom", "updatedAt")
SELECT c->>'key', true, 'MOVED', (c->>'promotedAt')::timestamptz AT TIME ZONE 'UTC', (c->>'promotedAt')::timestamptz AT TIME ZONE 'UTC', now()
FROM "app_settings" s, jsonb_array_elements(s."value"->'cells') AS c
WHERE s."key" = 'knowledge.auto_cells'
  AND c->>'key' IS NOT NULL AND c->>'promotedAt' IS NOT NULL
  AND (c->>'demotedAt') IS NULL
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "auto_cell_changes" ("id", "key", "change", "by", "actorId", "detail", "at")
SELECT 'mig5p' || md5(c::text), c->>'key', 'PROMOTE', 'MIGRATION', c->>'promotedById', jsonb_build_object('source', 'MOVED', 'note', c->>'note'), (c->>'promotedAt')::timestamptz AT TIME ZONE 'UTC'
FROM "app_settings" s, jsonb_array_elements(s."value"->'cells') AS c
WHERE s."key" = 'knowledge.auto_cells' AND c->>'key' IS NOT NULL AND c->>'promotedAt' IS NOT NULL;

INSERT INTO "auto_cell_changes" ("id", "key", "change", "by", "actorId", "detail", "at")
SELECT 'mig5d' || md5(c::text), c->>'key', 'DEMOTE', 'MIGRATION', c->>'demotedById', jsonb_build_object('reason', jsonb_build_object('code', 'manager')), (c->>'demotedAt')::timestamptz AT TIME ZONE 'UTC'
FROM "app_settings" s, jsonb_array_elements(s."value"->'cells') AS c
WHERE s."key" = 'knowledge.auto_cells' AND c->>'key' IS NOT NULL AND (c->>'demotedAt') IS NOT NULL;
