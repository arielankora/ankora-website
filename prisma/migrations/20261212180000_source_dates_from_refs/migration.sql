-- 12.12.2026 (Grantor): sources registered through propose_knowledge
-- without a date. The overview's learning chart read them as knowledge that
-- arrived the day they were registered. Where the source's own reference
-- says when it was, that date is filled in; nothing that has a date is
-- touched. New sources get the same date in lib/mcp/client-file-tools.ts.

-- A WhatsApp stretch: its last day ("<conversation>:<from>:<to>").
UPDATE "client_sources" s
SET "occurredAt" = split_part(r.ref ->> 'id', ':', 3)::timestamp
FROM (
  SELECT cs."id", e AS ref
  FROM "client_sources" cs, jsonb_array_elements(cs."externalRefs") e
  WHERE cs."occurredAt" IS NULL
    AND e ->> 'system' = 'WHATSAPP'
    AND e ->> 'id' ~ '^[^:]+:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$'
) r
WHERE s."id" = r."id" AND s."occurredAt" IS NULL;

-- A recorded call: when it was.
UPDATE "client_sources" s
SET "occurredAt" = c."callAt"
FROM "client_sources" cs
JOIN LATERAL jsonb_array_elements(cs."externalRefs") e ON e ->> 'system' = 'CALL'
JOIN "call_recordings" c ON c."id" = e ->> 'id'
WHERE s."id" = cs."id" AND s."occurredAt" IS NULL;

-- A scanned mailbox's thread: its newest email. The email read up to is not
-- kept on the source, so this can be a little later than the last one read.
UPDATE "client_sources" s
SET "occurredAt" = t."lastEmailAt"
FROM "client_sources" cs
JOIN LATERAL jsonb_array_elements(cs."externalRefs") e ON e ->> 'system' = 'MAIL'
JOIN "mail_threads" t ON t."id" = e ->> 'id'
WHERE s."id" = cs."id" AND s."occurredAt" IS NULL;
