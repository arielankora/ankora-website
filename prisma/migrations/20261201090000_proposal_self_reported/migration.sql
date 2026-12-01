-- 1.12.2026: whether a contact wrote the source of a proposal about them,
-- for measuring updates written by someone else (lib/proposal-author.ts).
-- Null for every proposal before it: unknown.
ALTER TABLE "knowledge_proposals" ADD COLUMN "selfReported" BOOLEAN;
