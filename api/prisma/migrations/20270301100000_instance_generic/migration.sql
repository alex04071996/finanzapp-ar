-- Fase 13-1 — instancia genérica: huecos conocidos de Estadísticas como dato de cada usuario
-- (antes una lista fija en el código) y zona horaria por omisión America/Mexico_City (la de
-- cada instancia vive en instance_config.timezone; las existentes conservan la suya).
-- Idempotente: tras un rollback a < v1.28.0 y una nueva marca de la base, se puede reaplicar.

-- AlterTable (solo el valor por omisión; las filas existentes no cambian)
ALTER TABLE "instance_config" ALTER COLUMN "timezone" SET DEFAULT 'America/Mexico_City';

-- CreateTable
CREATE TABLE IF NOT EXISTS "stats_known_gaps" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "from_month" VARCHAR(7) NOT NULL,
    "to_month" VARCHAR(7) NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stats_known_gaps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stats_known_gaps_months_chk" CHECK (
      "from_month" ~ '^\d{4}-(0[1-9]|1[0-2])$' AND "to_month" ~ '^\d{4}-(0[1-9]|1[0-2])$' AND "from_month" <= "to_month"
    ),
    CONSTRAINT "stats_known_gaps_message_chk" CHECK (length(btrim("message")) > 0)
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "stats_known_gaps_user_id_idx" ON "stats_known_gaps"("user_id");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stats_known_gaps_user_id_fkey') THEN
    ALTER TABLE "stats_known_gaps" ADD CONSTRAINT "stats_known_gaps_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
