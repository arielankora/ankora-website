-- 17.12.2026: when the nightly run last read a chat again (Unipile's last activity time then).
ALTER TABLE "comms_conversations" ADD COLUMN "recheckedThrough" TIMESTAMP(3);
