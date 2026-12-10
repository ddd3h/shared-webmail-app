-- 定期の振込申請（毎月）。登録した内容から、支払期日の25日前に、承認待ちの振込申請を1か月に1件だけ自動作成する。
CREATE TABLE IF NOT EXISTS "recurring_payment_plans" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "deduction_amount" INTEGER NOT NULL DEFAULT 0,
    "fee" INTEGER NOT NULL DEFAULT 0,
    "fee_bearer" TEXT NOT NULL DEFAULT 'us',
    "description" TEXT,
    "due_day" INTEGER NOT NULL,
    "starts_month" TEXT NOT NULL,
    "ends_month" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_payment_plans_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "recurring_payment_plans_user_id_idx" ON "recurring_payment_plans"("user_id");
CREATE INDEX IF NOT EXISTS "recurring_payment_plans_vendor_id_idx" ON "recurring_payment_plans"("vendor_id");
CREATE INDEX IF NOT EXISTS "recurring_payment_plans_active_idx" ON "recurring_payment_plans"("active");
DO $$ BEGIN
  ALTER TABLE "recurring_payment_plans" ADD CONSTRAINT "recurring_payment_plans_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "recurring_payment_plans" ADD CONSTRAINT "recurring_payment_plans_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "payment_vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "recurring_payment_plans" ADD CONSTRAINT "recurring_payment_plans_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 自動作成した申請の印（`recurring:<計画ID>:<YYYY-MM>`）。同じ月に二度作らない。
ALTER TABLE "payment_requests" ADD COLUMN IF NOT EXISTS "auto_key" TEXT;
ALTER TABLE "payment_requests" ADD COLUMN IF NOT EXISTS "recurring_plan_id" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "payment_requests_auto_key_key" ON "payment_requests"("auto_key");
CREATE INDEX IF NOT EXISTS "payment_requests_recurring_plan_id_idx" ON "payment_requests"("recurring_plan_id");
DO $$ BEGIN
  ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_recurring_plan_id_fkey" FOREIGN KEY ("recurring_plan_id") REFERENCES "recurring_payment_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
