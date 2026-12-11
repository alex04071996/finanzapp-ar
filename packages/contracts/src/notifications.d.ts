// ─────────────────── Notificaciones ─────────────────────

export type NotificationType =
  | 'credit_payment_reminder'
  | 'monthly_cut_reminder'
  | 'cut_off_proximity_check'
  | 'sub_account_created'
  | 'post_payment_reconciliation'
  | 'security_setup_required'
  | 'recurring_auto_failed' // Fase 8a-1: un recurrente automático no se pudo registrar (queda por confirmar)
  | 'recurring_paused' // Fase 8a-1: plantilla pausada porque su cuenta/tarjeta se archivó
  | 'budget_threshold' // Fase 8a-2: una categoría (o el global) llegó al 80 %, 100 % o se rebasó
  | 'term_investment_maturity' // Fase 10a-1: vence hoy (o venció sin registrar) una inversión a plazo
  | 'dividend_due' // Fase 10b-1: dividendo esperado por confirmar (reference_type 'broker_dividend', id = clave)
  | 'price_sync_failed' // Fase 10b-1.1: el job de precios falló 3 días seguidos (reference_type 'price_sync')
  | 'job_payment_due' // Fase 11-1: hoy vence un cobro esperado de un trabajo (reference_type 'job_expected_payment', id = cobro esperado)
  | 'recurring_suggestions' // Fase 12-3: hay recurrentes sugeridas nuevas (una alerta agrupada por corrida; se revisan en la web)
  | 'session_compromised' // Fase 13-2 (N-2): reuso de un refresh token ya reemplazado, fuera de la ventana de gracia (reference_type 'session')
  | 'new_device_login' // Fase 13-2 (M-1): primer inicio de sesión desde un device_id nuevo (reference_type 'session')
  | 'login_attempts_warning'; // Fase 13-2 (N-1): 5 intentos de login fallidos seguidos contra la cuenta (sin reference)

export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  scheduled_for: string;
  sent_at: string | null;
  read_at: string | null;
  reference_id: string | null;
  reference_type: string | null;
  created_at: string;
}

export interface UnreadNotificationsResponse {
  count: number;
  notifications: Notification[];
  // Fase 12-1: historial = las LEÍDAS, de la más reciente a la más antigua (se conservan 30 por usuario;
  // las más antiguas se borran). Opcional: servidores < v1.25.0 no lo mandan.
  history?: Notification[];
}

/**
 * PUT /api/notifications/read-by-reference (Fase 12-1): marca leídas las alertas NO leídas de ese tipo y
 * referencia (al tocar un aviso local del teléfono). Leer no resuelve nada: el pendiente sigue en su lista.
 */
export interface ReadByReferenceRequest {
  type: NotificationType;
  reference_id: string;
}

export interface MarkAllReadResponse {
  marked: number;
}

// ── Fase 5: calendario de notificaciones LOCALES del móvil ──
// GET /api/notifications/schedule?days=60 (1–90). Eventos fechados (fecha civil de la
// instancia) con id ESTABLE: el móvil cancela lo que programó y reprograma estos
// (idempotente) a la hora elegida en Ajustes. Avisos de pago solo si hay deuda.
export type ScheduledEventType =
  | 'payment_reminder' // N días antes de la fecha límite (reminder_days_before de la tarjeta)
  | 'payment_due' // el día de la fecha límite de pago
  | 'cutoff_review' // día de corte: revisar compras cerca del corte
  | 'monthly_cut' // día 1: corte mensual de débito
  | 'recurring_due' // Fase 8a-1: ocurrencia recurrente por confirmar (plantillas en modo confirmar)
  | 'term_maturity' // Fase 10a-1: vence una inversión a plazo
  | 'dividend_due' // Fase 10b-1: fecha estimada de un dividendo (por confirmar)
  | 'job_payment_due'; // Fase 11-1: cobro esperado de un trabajo (con pendiente)

// Clientes viejos ignoran un `screen` que no conocen (no abren nada).
export interface ScheduledEventTarget {
  screen: 'credit_card' | 'monthly_cut' | 'recurring' | 'investment' | 'dividend' | 'job';
  id?: string; // tarjeta (credit_card), plantilla (recurring), inversión (investment), clave del dividendo esperado (dividend) o trabajo (job)
  date?: string; // recurring: fecha de la ocurrencia (YYYY-MM-DD)
}

export interface ScheduledEvent {
  id: string; // estable entre llamadas, p. ej. "pay-due:<cardId>:2026-12-02"
  type: ScheduledEventType;
  date: string; // YYYY-MM-DD
  title: string;
  body: string;
  target: ScheduledEventTarget;
  // Fase 12-1: alerta del panel que corresponde a este aviso (si hay): al tocarlo se marca leída.
  alert?: { type: NotificationType; reference_id: string } | null;
}

export interface NotificationScheduleResponse {
  generated_at: string;
  timezone: string;
  days: number;
  events: ScheduledEvent[];
}
