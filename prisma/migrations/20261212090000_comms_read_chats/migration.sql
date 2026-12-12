-- 12.12.2026: the chats the WhatsApp history load read and found nothing to
-- keep in, so the next night passes them over (lib/comms/whatsapp-store.ts).
-- Starts empty: the first night after it fills it.
CREATE TABLE "comms_read_chats" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "externalChatId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "comms_read_chats_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "comms_read_chats_channelId_externalChatId_key" ON "comms_read_chats"("channelId", "externalChatId");

ALTER TABLE "comms_read_chats" ADD CONSTRAINT "comms_read_chats_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "comms_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
