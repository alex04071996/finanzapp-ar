import type { NotificationType } from '@finanzapp/contracts';

// Mapea una notificación a la ruta del recurso relacionado (o null).
export function getNotificationRoute(
  type: string,
  referenceId: string | null,
  referenceType: string | null,
): string | null {
  if (referenceType === 'credit_card' && referenceId) {
    // credit_payment_reminder, cut_off_proximity_check
    return `/credit/${referenceId}`;
  }
  // Fase 10a-1: vencimiento de una inversión a plazo → su detalle.
  if (referenceType === 'term_investment' && referenceId) return `/investments/${referenceId}`;
  if (referenceType === 'debit_account' && referenceId) {
    // sub_account_created → detalle para configurar el excedente
    return `/debit/${referenceId}`;
  }
  if (referenceType === 'credit_cycle') {
    // post_payment_reconciliation → no hay ruta directa a un ciclo
    return '/credit';
  }
  // security_setup_required (referenceType 'user') → configurar preguntas
  if (referenceType === 'user' || type === 'security_setup_required') {
    return '/settings/security-questions';
  }
  // Fase 10b-1: dividendo esperado → su confirmación.
  if (referenceType === 'broker_dividend' && referenceId) return `/recurring/dividend?key=${encodeURIComponent(referenceId)}`;
  // Fase 8a-1: recurrentes → lista "Por confirmar"
  if (referenceType === 'recurring_template' || type === 'recurring_auto_failed' || type === 'recurring_paused') return '/recurring';
  // Fase 8a-2: presupuesto → pantalla de solo lectura
  if (referenceType === 'budget' || type === 'budget_threshold') return '/budget';
  // monthly_cut_reminder → corte mensual
  if (type === 'monthly_cut_reminder') return '/debit/period/close';
  // Fase 11-1: cobro esperado de un trabajo → Ingresos extra.
  if (type === 'job_payment_due') return '/income';
  // Fase 13-2 (N-2): posible token comprometido → Ajustes.
  if (type === 'session_compromised') return '/settings';
  // Fase 13-2 (M-1): nuevo dispositivo → Ajustes (la lista de sesiones vive en la web).
  if (type === 'new_device_login') return '/settings';
  // Fase 13-2 (N-1): intentos fallidos → Ajustes (cambiar contraseña).
  if (type === 'login_attempts_warning') return '/settings';
  return null;
}

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  credit_payment_reminder: 'Recordatorio de pago',
  cut_off_proximity_check: 'Verificar compras',
  monthly_cut_reminder: 'Corte mensual',
  sub_account_created: 'Excedente creado',
  post_payment_reconciliation: 'Confirmar saldo',
  security_setup_required: 'Configuración de seguridad',
  recurring_auto_failed: 'Recurrente sin registrar', // Fase 8a-1
  recurring_paused: 'Recurrente pausado',
  budget_threshold: 'Presupuesto', // Fase 8a-2
  term_investment_maturity: 'Vencimiento de inversión', // Fase 10a-1
  dividend_due: 'Dividendo por confirmar', // Fase 10b-1
  price_sync_failed: 'Precios automáticos', // Fase 10b-1.1 (el APK 1.17.0 la muestra como «Aviso»)
  job_payment_due: 'Cobro esperado', // Fase 11-1 (el APK 1.18.1 la muestra como «Aviso»)
  recurring_suggestions: 'Recurrentes sugeridas', // Fase 12-3 (el APK 1.22.0 la muestra como «Aviso»)
  session_compromised: 'Posible token comprometido', // Fase 13-2 (N-2)
  new_device_login: 'Nuevo dispositivo', // Fase 13-2 (M-1)
  login_attempts_warning: 'Intentos fallidos de inicio de sesión', // Fase 13-2 (N-1)
};

// Fase 12-3 — alertas que se resuelven SOLO en la web: al tocarlas se marcan leídas y se
// explica dónde revisarlas (sin pantalla en el teléfono).
export function webOnlyNotice(type: string): { title: string; message: string } | null {
  if (type === 'recurring_suggestions') {
    return {
      title: 'Recurrentes sugeridas',
      message: 'Las sugerencias se revisan en la web: Recurrentes → Sugerencias. Ahí puedes crear la recurrente o descartarla; nada se crea solo.',
    };
  }
  return null;
}
