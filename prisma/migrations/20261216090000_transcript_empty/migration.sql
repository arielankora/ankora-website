-- 16.12.2026: an empty call recording (0 seconds, a few bytes) is not sent
-- to transcription. It failed three times at OpenAI and raised a critical
-- issue for a call nobody answered (lib/comms/call-store.ts).
ALTER TYPE "TranscriptStatus" ADD VALUE 'EMPTY';
