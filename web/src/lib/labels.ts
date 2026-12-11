import type { MovementDto, MovementKind, NotificationType } from '@finanzapp/contracts';
import { categoryLabel } from '@finanzapp/labels';

// Etiquetas de UI (valores runtime tipados contra el contrato; los TIPOS viven
// en @finanzapp/contracts). Fase 7a-1: las de categorías vienen de
// @finanzapp/labels (compartidas con el móvil; el API tiene una copia probada).
export {
  CATEGORY_LABELS,
  EXPENSE_CATEGORY_OPTIONS,
  INCOME_CATEGORY_OPTIONS,
  UNCATEGORIZED_LABEL,
  categoryLabel,
} from '@finanzapp/labels';

// Fix C1 — convención: ninguna búsqueda en un mapa de enums puede tronar ante un
// valor nuevo (servidor más nuevo que el cliente, dato viejo en caché). Un valor
// desconocido degrada a un neutro: el valor crudo o el `fallback` indicado.
export function labelOf(map: Readonly<Record<string, string>>, value: string | null | undefined, fallback?: string): string {
  if (value === null || value === undefined || value === '') return fallback ?? '—';
  return Object.prototype.hasOwnProperty.call(map, value) ? map[value]! : (fallback ?? value);
}

/** Objeto asociado a `value` (estilo, ícono, ruta…); desconocido → `fallback`. */
export function metaOf<T>(map: Readonly<Record<string, T>>, value: string | null | undefined, fallback: NoInfer<T>): T {
  return value != null && Object.prototype.hasOwnProperty.call(map, value) ? map[value]! : fallback;
}

export const KIND_LABELS: Record<MovementKind, string> = {
  expense: 'Gasto',
  income: 'Depósito',
  interest: 'Rendimiento',
  transfer: 'Traspaso',
  card_payment: 'Pago de tarjeta',
  adjustment: 'Ajuste con el banco',
  loan: 'Préstamo', // Fase 9-1: desembolso, pago o abono a capital
  investment: 'Inversión a plazo', // Fase 10a-1: apertura, vencimiento o reinversión
  property: 'Inmueble', // Fase 10a-2: compra/venta y depósitos en garantía (no son ingreso ni gasto)
  broker: 'Bolsa', // Fase 10b: depósito o retiro de una casa de bolsa (traspaso; el rendimiento retirado sí es ingreso)
  refund: 'Devolución', // Fase 12-1: devolución de una venta o trabajo cobrado (resta del ingreso; no es gasto)
};

// Chip de la columna "Categoría" (Fase 7a-1): la categoría efectiva (gastos,
// depósitos y las derivadas); "Sin categoría" en gastos/depósitos sin ella; en el
// resto (traspaso, pago de tarjeta, otro ajuste), el tipo de movimiento.
export function movementChip(m: MovementDto): string {
  if (m.category) return categoryLabel(m.category);
  if (m.categorizable) return categoryLabel(null);
  return labelOf(KIND_LABELS, m.kind, 'Movimiento');
}

// Columna "Cuenta": las tarjetas se marcan como crédito ("Tarjeta Azul · crédito").
// Fix H1: las cuentas/tarjetas archivadas conservan su historial y se marcan.
export function movementAccount(m: MovementDto): string {
  const name = m.account.archived ? `${m.account.name} (archivada)` : m.account.name;
  return m.source === 'credit' ? `${name} · crédito` : name;
}

// Destino de cada alerta (sección donde se resuelve).
export const NOTIFICATION_ROUTE: Record<NotificationType, '/credit' | '/debit' | '/period' | '/settings' | '/recurring' | '/budget' | '/investments' | '/income'> = {
  credit_payment_reminder: '/credit',
  cut_off_proximity_check: '/credit',
  post_payment_reconciliation: '/credit',
  monthly_cut_reminder: '/period',
  sub_account_created: '/debit',
  security_setup_required: '/settings',
  recurring_auto_failed: '/recurring', // Fase 8a-1
  recurring_paused: '/recurring',
  budget_threshold: '/budget', // Fase 8a-2
  term_investment_maturity: '/investments', // Fase 10a-1
  dividend_due: '/investments', // Fase 10b-1
  price_sync_failed: '/investments', // Fase 10b-1.1 (Bolsa: registrar precios a mano)
  job_payment_due: '/income', // Fase 11-1 (Ingresos extra: registrar el cobro)
  recurring_suggestions: '/recurring', // Fase 12-3 (Recurrentes → Sugerencias)
  session_compromised: '/settings', // Fase 13-2 (N-2: posible token comprometido)
  new_device_login: '/settings', // Fase 13-2 (M-1: nuevo dispositivo — lista de sesiones)
  login_attempts_warning: '/settings', // Fase 13-2 (N-1: intentos fallidos — cambiar contraseña)
};
