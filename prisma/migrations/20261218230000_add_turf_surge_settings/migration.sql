-- CreateTable
CREATE TABLE IF NOT EXISTS "turf_surge_settings" (
    "id" TEXT NOT NULL,
    "turf_id" TEXT NOT NULL,
    "surge_enabled" BOOLEAN NOT NULL DEFAULT true,
    "max_multiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.3,
    "calendar_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
    "prime_evenings_enabled" BOOLEAN NOT NULL DEFAULT true,
    "friday_prime_enabled" BOOLEAN NOT NULL DEFAULT true,
    "weekend_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
    "special_events_enabled" BOOLEAN NOT NULL DEFAULT true,
    "occupancy_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
    "cancellation_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
    "surge_require_approval" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "turf_surge_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "turf_surge_settings_turf_id_key" ON "turf_surge_settings"("turf_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "turf_surge_settings_turf_id_idx" ON "turf_surge_settings"("turf_id");

-- AddForeignKey
ALTER TABLE "turf_surge_settings" ADD CONSTRAINT "turf_surge_settings_turf_id_fkey" FOREIGN KEY ("turf_id") REFERENCES "Turf"("id") ON DELETE CASCADE ON UPDATE CASCADE;
