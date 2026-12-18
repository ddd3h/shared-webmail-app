-- 重要度モード: one tier per thread (最重要 / 重要 / その他), the bulk-mail mark and the senders a mailbox remembers (docs/37_mail_importance.md)
-- Existing threads start as 'normal' with importance_scored_at NULL: the backfill in tick() scores them, newest first.
-- CreateEnum
CREATE TYPE "ThreadImportance" AS ENUM ('high', 'normal', 'low');

-- AlterTable
ALTER TABLE "threads" ADD COLUMN     "importance" "ThreadImportance" NOT NULL DEFAULT 'normal',
ADD COLUMN     "importance_manual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "importance_reason" TEXT,
ADD COLUMN     "importance_scored_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "is_bulk" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "importance_senders" (
    "id" TEXT NOT NULL,
    "mailbox_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "level" "ThreadImportance" NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "importance_senders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "importance_senders_mailbox_id_address_key" ON "importance_senders"("mailbox_id", "address");

-- AddForeignKey
ALTER TABLE "importance_senders" ADD CONSTRAINT "importance_senders_mailbox_id_fkey" FOREIGN KEY ("mailbox_id") REFERENCES "mailboxes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "importance_senders" ADD CONSTRAINT "importance_senders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

