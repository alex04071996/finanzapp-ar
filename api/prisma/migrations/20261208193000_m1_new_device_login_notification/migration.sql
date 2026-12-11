-- Fase 13-2 (M-1) — alerta "nuevo dispositivo inició sesión", sin email, por el
-- mismo canal que las demás (ScheduledNotification). Aditivo y seguro en
-- Postgres 16 (igual que session_compromised en la migración anterior).
ALTER TYPE "NotificationType" ADD VALUE 'new_device_login';
