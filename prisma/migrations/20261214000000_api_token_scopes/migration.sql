-- API tokens: one token may allow several kinds of access (scopes) instead of a single kind (docs/36_api_tokens.md)
ALTER TABLE "api_tokens" ADD COLUMN "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
-- existing tokens (swa_exp_...) keep working with the scope they were issued for
UPDATE "api_tokens" SET "scopes" = ARRAY["kind"] WHERE "kind" IS NOT NULL AND "kind" <> '';
DROP INDEX IF EXISTS "api_tokens_user_id_kind_idx";
ALTER TABLE "api_tokens" DROP COLUMN "kind";
CREATE INDEX IF NOT EXISTS "api_tokens_user_id_idx" ON "api_tokens"("user_id");
