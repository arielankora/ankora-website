-- 12.12.2026 (Ariel): the overview's learning chart shows when knowledge
-- was created, not when Ankora read it. 20261212180000_source_dates_from_refs
-- dated a WhatsApp stretch by its last day; it is now its first day, as new
-- sources are (lib/mcp/client-file-tools.ts). Only a source still holding
-- exactly the last day changes: a date anyone set otherwise stays.
UPDATE "client_sources" s
SET "occurredAt" = split_part(r.ref ->> 'id', ':', 2)::timestamp
FROM (
  SELECT cs."id", e AS ref
  FROM "client_sources" cs, jsonb_array_elements(cs."externalRefs") e
  WHERE e ->> 'system' = 'WHATSAPP'
    AND e ->> 'id' ~ '^[^:]+:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$'
) r
WHERE s."id" = r."id"
  AND s."occurredAt" = split_part(r.ref ->> 'id', ':', 3)::timestamp;
