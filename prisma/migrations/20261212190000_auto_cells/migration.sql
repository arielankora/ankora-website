-- 12.12.2026, stage 3 of extraction quality (lib/auto-cells.ts): cells of
-- the extraction's proposals moved to automatic from the data. Ariel
-- approved moving three cells, all at a high review level:
--   SYSTEM|CREATE|HIGH          a new system (as-is 97%, lower bound 85.1%, n=34)
--   FACT.TEMPORARY|CREATE|HIGH  new temporary information
--   FACT.TEMPORARY|CHANGE|HIGH  an update of temporary information
--                               (both together: as-is 98%, lower bound 88.9%, n=47)
-- Each counts its first 14 days of full review from now (deploy time),
-- then the usual 20% sample (lib/auto-apply.ts). Written once: a database
-- that already has the setting keeps it.
INSERT INTO "app_settings" ("key", "value", "updatedAt")
VALUES (
  'knowledge.auto_cells',
  jsonb_build_object(
    'cells',
    jsonb_build_array(
      jsonb_build_object('key', 'SYSTEM|CREATE|HIGH', 'promotedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'promotedById', NULL, 'note', 'אושר על ידי אריאל, 12.12.2026', 'demotedAt', NULL, 'demotedById', NULL),
      jsonb_build_object('key', 'FACT.TEMPORARY|CREATE|HIGH', 'promotedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'promotedById', NULL, 'note', 'אושר על ידי אריאל, 12.12.2026', 'demotedAt', NULL, 'demotedById', NULL),
      jsonb_build_object('key', 'FACT.TEMPORARY|CHANGE|HIGH', 'promotedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'promotedById', NULL, 'note', 'אושר על ידי אריאל, 12.12.2026', 'demotedAt', NULL, 'demotedById', NULL)
    )
  ),
  now()
)
ON CONFLICT ("key") DO NOTHING;
