-- SSO: in-house apps log people in with their account here (docs/40_sso.md). New tables only.
-- CreateTable
CREATE TABLE "sso_clients" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "secret_set_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redirect_uris" TEXT[],
    "logout_uri" TEXT,
    "access" TEXT NOT NULL DEFAULT 'everyone',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sso_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_client_units" (
    "client_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,

    CONSTRAINT "sso_client_units_pkey" PRIMARY KEY ("client_id","unit_id")
);

-- CreateTable
CREATE TABLE "sso_client_users" (
    "client_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,

    CONSTRAINT "sso_client_users_pkey" PRIMARY KEY ("client_id","user_id")
);

-- CreateTable
CREATE TABLE "sso_grants" (
    "id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "code_expires_at" TIMESTAMP(3) NOT NULL,
    "code_used_at" TIMESTAMP(3),
    "redirect_uri" TEXT NOT NULL,
    "code_challenge" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "nonce" TEXT,
    "auth_time" TIMESTAMP(3) NOT NULL,
    "token_hash" TEXT,
    "token_expires_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sso_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_logouts" (
    "id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "sid" TEXT,
    "reason" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "delivered_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sso_logouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_keys" (
    "id" TEXT NOT NULL,
    "private_enc" TEXT NOT NULL,
    "public_jwk" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMP(3),

    CONSTRAINT "sso_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sso_client_units_unit_id_idx" ON "sso_client_units"("unit_id");

-- CreateIndex
CREATE INDEX "sso_client_users_user_id_idx" ON "sso_client_users"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sso_grants_code_hash_key" ON "sso_grants"("code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "sso_grants_token_hash_key" ON "sso_grants"("token_hash");

-- CreateIndex
CREATE INDEX "sso_grants_user_id_idx" ON "sso_grants"("user_id");

-- CreateIndex
CREATE INDEX "sso_grants_session_id_idx" ON "sso_grants"("session_id");

-- CreateIndex
CREATE INDEX "sso_grants_client_id_created_at_idx" ON "sso_grants"("client_id", "created_at");

-- CreateIndex
CREATE INDEX "sso_logouts_next_at_idx" ON "sso_logouts"("next_at");

-- AddForeignKey
ALTER TABLE "sso_client_units" ADD CONSTRAINT "sso_client_units_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "sso_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_client_units" ADD CONSTRAINT "sso_client_units_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "org_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_client_users" ADD CONSTRAINT "sso_client_users_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "sso_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_client_users" ADD CONSTRAINT "sso_client_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_grants" ADD CONSTRAINT "sso_grants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "sso_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_grants" ADD CONSTRAINT "sso_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_logouts" ADD CONSTRAINT "sso_logouts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "sso_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

