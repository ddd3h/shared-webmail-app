-- the 部署 a person applies for a business trip (chosen when applying): its approvers decide the request
ALTER TABLE "business_trips" ADD COLUMN IF NOT EXISTS "unit_id" TEXT;
CREATE INDEX IF NOT EXISTS "business_trips_unit_id_idx" ON "business_trips"("unit_id");
DO $$ BEGIN
  ALTER TABLE "business_trips" ADD CONSTRAINT "business_trips_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "org_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- trips already made: a person in exactly one 部署 applies for it (people in several keep "not chosen")
UPDATE "business_trips" t SET "unit_id" = m."unit_id"
FROM (SELECT "user_id", MIN("unit_id") AS "unit_id" FROM "org_memberships" GROUP BY "user_id" HAVING COUNT(*) = 1) m
WHERE m."user_id" = t."user_id" AND t."unit_id" IS NULL;
