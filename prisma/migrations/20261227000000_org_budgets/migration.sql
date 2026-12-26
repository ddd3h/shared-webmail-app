-- 部署ごとの経費予算。表を1つ足し、経費の申請に2つの列（申請したときに予算を超えていた控え）を足す。
-- 今ある申請では2つの列は空のまま（扱いは変わらない）。ただし利用日が予算の期間に入る申請は、使った額・承認待ちに数える。
-- 予算を登録するまで、申請の動きは変わらない。
-- AlterTable
ALTER TABLE "expense_claims" ADD COLUMN     "budget_over" JSONB,
ADD COLUMN     "escalated_unit_id" TEXT;

-- CreateTable
CREATE TABLE "org_budgets" (
    "id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "over_action" TEXT NOT NULL,
    "note" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "org_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "org_budgets_unit_id_start_date_end_date_key" ON "org_budgets"("unit_id", "start_date", "end_date");

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_escalated_unit_id_fkey" FOREIGN KEY ("escalated_unit_id") REFERENCES "org_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_budgets" ADD CONSTRAINT "org_budgets_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "org_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_budgets" ADD CONSTRAINT "org_budgets_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

