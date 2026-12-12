-- 12.12.2026: measuring extraction quality (lib/proposal-quality.ts).
-- What was true when a proposal arrived (its review level, approval tier
-- and the extraction guide version in force), and whether it was decided
-- together with others. Null for every proposal before it: readers compute
-- the level, and read "together" from the audit row of the decision.
ALTER TABLE "knowledge_proposals" ADD COLUMN "reviewLevel" TEXT;
ALTER TABLE "knowledge_proposals" ADD COLUMN "tierAtCreation" TEXT;
ALTER TABLE "knowledge_proposals" ADD COLUMN "guideVersion" INTEGER;
ALTER TABLE "knowledge_proposals" ADD COLUMN "bulk" BOOLEAN;
