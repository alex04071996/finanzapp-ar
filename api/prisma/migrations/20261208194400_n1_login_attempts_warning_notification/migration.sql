-- Fase 13-2 (N-1): alerta "varios intentos de login fallidos" contra la cuenta.
ALTER TYPE "NotificationType" ADD VALUE 'login_attempts_warning';
