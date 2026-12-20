-- 全銀データの合算: 合算前の件数と、振込ごとの内訳（口座番号は含まない）、最初にダウンロードした日時
-- AlterTable
ALTER TABLE "transfer_batches" ADD COLUMN "downloaded_at" TIMESTAMP(3),
ADD COLUMN "source_count" INTEGER,
ADD COLUMN "summary" JSONB;

-- 今までにダウンロードされたデータは、監査ログの最初のダウンロードの日時で埋める
UPDATE "transfer_batches" b SET "downloaded_at" = d.first_at
FROM (
  SELECT "target_id", MIN("created_at") AS first_at FROM "audit_logs"
  WHERE "action_type" = 'transfer_batch_download' AND "target_type" = 'transfer_batches' AND "target_id" IS NOT NULL
  GROUP BY "target_id"
) d
WHERE d."target_id" = b."id";
