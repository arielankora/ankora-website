-- 12.12.2026: a task proposal nobody decided within 14 days expires
-- (lib/app-domain/proposal-expiry.ts, the proposal-expiry cron). Not a
-- rejection: it leaves the approvals screen and is counted on its own.
ALTER TYPE "ProposalState" ADD VALUE 'EXPIRED';
