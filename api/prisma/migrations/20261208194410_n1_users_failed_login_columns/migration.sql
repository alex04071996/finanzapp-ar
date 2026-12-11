-- Fase 13-2 (N-1): retraso progresivo por cuenta ante logins fallidos, independiente del
-- límite por IP (ThrottlerGuard). Valor por omisión 0/NULL: un tag anterior que no las conoce
-- simplemente las ignora (no hace falta freno de rollback).
ALTER TABLE "users" ADD COLUMN "failed_login_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "failed_login_at" TIMESTAMP(3);
