-- CreateEnum
CREATE TYPE "check_outcome" AS ENUM ('UP', 'DEGRADED', 'DOWN', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "failure_kind" AS ENUM ('DNS_FAILURE', 'CONNECTION_REFUSED', 'CONNECTION_RESET', 'TIMEOUT', 'TLS_ERROR', 'UNEXPECTED_STATUS', 'TOO_MANY_REDIRECTS', 'TARGET_NOT_ALLOWED', 'INTERNAL_ERROR');

-- CreateEnum
CREATE TYPE "check_request_status" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'CANCELLED', 'FAILED');

-- CreateTable
CREATE TABLE "check_results" (
    "id" BIGSERIAL NOT NULL,
    "monitor_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "latency_ms" INTEGER,
    "outcome" "check_outcome" NOT NULL,
    "failure_kind" "failure_kind",
    "http_status" SMALLINT,
    "redirect_count" SMALLINT NOT NULL DEFAULT 0,
    "remote_ip" INET,
    "error_detail" VARCHAR(200),

    CONSTRAINT "check_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "check_requests" (
    "monitor_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "status" "check_request_status" NOT NULL DEFAULT 'PENDING',
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "result_id" BIGINT,

    CONSTRAINT "check_requests_pkey" PRIMARY KEY ("monitor_id")
);

-- CreateIndex
CREATE INDEX "check_results_monitor_id_started_at_idx" ON "check_results"("monitor_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "check_requests_id_key" ON "check_requests"("id");

-- CreateIndex
CREATE UNIQUE INDEX "check_requests_result_id_key" ON "check_requests"("result_id");

-- CreateIndex
CREATE INDEX "check_requests_status_requested_at_idx" ON "check_requests"("status", "requested_at");

-- AddForeignKey
ALTER TABLE "check_results" ADD CONSTRAINT "check_results_monitor_id_fkey" FOREIGN KEY ("monitor_id") REFERENCES "monitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "check_requests" ADD CONSTRAINT "check_requests_monitor_id_fkey" FOREIGN KEY ("monitor_id") REFERENCES "monitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "check_requests" ADD CONSTRAINT "check_requests_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "check_results"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Constraints que o Prisma não expressa (data-model.md §3.5).
ALTER TABLE "check_results"
  ADD CONSTRAINT "check_results_latency_check" CHECK ("latency_ms" >= 0),
  ADD CONSTRAINT "check_results_http_status_check" CHECK ("http_status" BETWEEN 100 AND 599),
  ADD CONSTRAINT "check_results_redirect_count_check" CHECK ("redirect_count" BETWEEN 0 AND 5),
  ADD CONSTRAINT "check_results_failure_kind_check" CHECK (
    ("outcome" IN ('UP', 'DEGRADED')) = ("failure_kind" IS NULL)
  );
