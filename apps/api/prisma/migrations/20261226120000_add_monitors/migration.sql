-- CreateEnum
CREATE TYPE "monitor_method" AS ENUM ('GET');

-- CreateTable
CREATE TABLE "monitors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "url" VARCHAR(2048) NOT NULL,
    "method" "monitor_method" NOT NULL DEFAULT 'GET',
    "interval_seconds" INTEGER NOT NULL DEFAULT 300,
    "timeout_ms" INTEGER NOT NULL DEFAULT 10000,
    "expected_status_min" SMALLINT NOT NULL DEFAULT 200,
    "expected_status_max" SMALLINT NOT NULL DEFAULT 299,
    "follow_redirects" BOOLEAN NOT NULL DEFAULT true,
    "is_paused" BOOLEAN NOT NULL DEFAULT false,
    "authorization_confirmed_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monitors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "monitors_user_id_created_at_idx" ON "monitors"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Constraints que o Prisma não expressa (data-model.md §3.4).
ALTER TABLE "monitors"
  ADD CONSTRAINT "monitors_name_not_blank_check" CHECK (char_length(btrim("name")) >= 1),
  ADD CONSTRAINT "monitors_url_scheme_check" CHECK ("url" ~* '^https?://'),
  ADD CONSTRAINT "monitors_interval_check" CHECK ("interval_seconds" IN (60, 300, 900, 1800, 3600)),
  ADD CONSTRAINT "monitors_timeout_check" CHECK ("timeout_ms" BETWEEN 1000 AND 30000),
  ADD CONSTRAINT "monitors_expected_status_check" CHECK (
    "expected_status_min" BETWEEN 100 AND 599
    AND "expected_status_max" BETWEEN "expected_status_min" AND 599
  );
