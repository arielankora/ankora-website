-- 16.12.2026: the chats where storing an incoming WhatsApp message failed,
-- for the nightly run to read again (lib/comms/whatsapp-store.ts). Starts
-- empty.
CREATE TABLE "comms_recheck_chats" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "externalChatId" TEXT NOT NULL,
    "failedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "comms_recheck_chats_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "comms_recheck_chats_channelId_externalChatId_key" ON "comms_recheck_chats"("channelId", "externalChatId");

ALTER TABLE "comms_recheck_chats" ADD CONSTRAINT "comms_recheck_chats_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "comms_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
