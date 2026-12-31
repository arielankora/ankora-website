-- 31.12.2026 (Ariel): the end date typed for a cycle was stored as that
-- day's midnight, so the cycle ended before its last day began. Entries of
-- 31.12 counted in no cycle, and entries of earlier days were refused.
--
-- The cycles that end on 31.12.2026 or on 31.1.2027 (Israel days) now run to
-- the end of that day. Older cycles are left as they are, on purpose.
-- Times are UTC; Israel is UTC+2 on both dates. Prepaid packages are not
-- touched, and neither is a cycle whose client already has a bank that
-- starts before the new end.
WITH target AS (
  SELECT
    b."id",
    CASE
      WHEN b."cycleEnd" < TIMESTAMP '2027-01-01 00:00:00' THEN TIMESTAMP '2026-12-31 21:59:59.999'
      ELSE TIMESTAMP '2027-01-31 21:59:59.999'
    END AS new_end
  FROM "hour_banks" b
  WHERE b."kind" = 'CYCLE'
    AND b."deletedAt" IS NULL
    AND (
      (b."cycleEnd" >= TIMESTAMP '2026-12-30 22:00:00' AND b."cycleEnd" < TIMESTAMP '2026-12-31 21:59:59.999')
      OR (b."cycleEnd" >= TIMESTAMP '2027-01-30 22:00:00' AND b."cycleEnd" < TIMESTAMP '2027-01-31 21:59:59.999')
    )
)
UPDATE "hour_banks" b
SET "cycleEnd" = t.new_end,
    -- Closed only because its end had passed: open again until the new end.
    "status" = CASE
      WHEN b."status" = 'CLOSED'
        AND t.new_end > (now() AT TIME ZONE 'UTC')
        AND NOT EXISTS (
          SELECT 1 FROM "hour_banks" n
          WHERE n."clientId" = b."clientId" AND n."deletedAt" IS NULL AND n."cycleStart" > b."cycleStart"
        )
      THEN 'OPEN'::"HourBankStatus"
      ELSE b."status"
    END,
    "updatedAt" = (now() AT TIME ZONE 'UTC')
FROM target t
WHERE b."id" = t."id"
  AND NOT EXISTS (
    SELECT 1 FROM "hour_banks" n
    WHERE n."clientId" = b."clientId" AND n."deletedAt" IS NULL
      AND n."cycleStart" > b."cycleStart" AND n."cycleStart" <= t.new_end
  );
