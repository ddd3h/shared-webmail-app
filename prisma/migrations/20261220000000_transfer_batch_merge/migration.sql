-- 全銀データの合算: 合算前の件数と、振込ごとの内訳（口座番号は含まない）
-- AlterTable
ALTER TABLE "transfer_batches" ADD COLUMN "source_count" INTEGER,
ADD COLUMN "summary" JSONB;
