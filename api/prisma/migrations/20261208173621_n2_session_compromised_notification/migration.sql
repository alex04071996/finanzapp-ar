-- Fase 13-2 (auditoría H-1, N-2): alerta de "posible token comprometido" al
-- detectar el reuso de un refresh token ya reemplazado, fuera de la ventana
-- de gracia de la rotación.
ALTER TYPE "NotificationType" ADD VALUE 'session_compromised';
