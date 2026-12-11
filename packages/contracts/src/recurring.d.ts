// ─────────────── Movimientos recurrentes (Fase 8a-1) ───────────────
// Motor GENÉRICO (lo reutilizarán rentas y pagos de préstamos): plantilla →
// ocurrencias (una por fecha) → movimiento vinculado a su ocurrencia.
import type { IncomeCategory } from './categories';
import type { TransactionCategory } from './credit';
import type { MovementSource } from './movements';

// Fase 8b-1: 'plan_contribution' = aportación VIRTUAL a una meta (no mueve dinero).
// Fase 9-1: 'loan_payment' = pago de un préstamo recibido (siempre con confirmación; monto de la tabla).
export type RecurringKind = 'debit_expense' | 'debit_deposit' | 'credit_purchase' | 'transfer' | 'plan_contribution' | 'loan_payment';
// weekly/biweekly: cada 7/14 días desde el inicio · semimonthly: día 15 y último
// día del mes · monthly/bimonthly/every_n_months: día del inicio cada 1/2/N meses
// (día inexistente → último del mes) · yearly: mismo día y mes (29-feb → 28).
export type RecurringFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'bimonthly' | 'every_n_months' | 'yearly';
export type RecurringEndType = 'none' | 'date' | 'count'; // count: repeticiones desde el inicio teórico
export type RecurringMode = 'confirm' | 'auto'; // auto solo con monto fijo
export type RecurringStatus = 'active' | 'paused';
// Un automático que falla queda 'por_confirmar' con `failure` (motivo).
export type OccurrenceStatus = 'por_confirmar' | 'confirmada' | 'omitida' | 'registrada_auto';

export interface RecurrenceRule {
  frequency: RecurringFrequency;
  interval_months: number | null; // solo every_n_months (≥ 2)
  start_date: string; // YYYY-MM-DD (obligatorio)
  end_type: RecurringEndType;
  end_date: string | null;
  max_occurrences: number | null;
}

export interface RecurringRef {
  id: string;
  name: string;
  archived: boolean;
}

export interface RecurringTemplate extends RecurrenceRule {
  id: string;
  kind: RecurringKind;
  account: RecurringRef | null; // débito / origen del traspaso
  to_account: RecurringRef | null; // destino del traspaso
  card: RecurringRef | null; // compra con tarjeta
  plan: RecurringRef | null; // Fase 8b-1: aportación a meta (archived = el plan ya no está activo)
  loan: RecurringRef | null; // Fase 9-1: pago de préstamo (archived = liquidado)
  // Fase 10a-2: renta de un inmueble (depósito "Rentas", siempre confirmar; se gestiona desde el contrato).
  // name = inmueble; archived = contrato terminado. Opcional: servidores < v1.20.0 no lo mandan.
  rental?: (RecurringRef & { contract_id: string }) | null;
  description: string;
  amount: string | null; // null = variable (se captura al confirmar)
  category: TransactionCategory | IncomeCategory | null;
  cashback_percentage: string | null;
  mode: RecurringMode;
  status: RecurringStatus;
  paused_reason: string | null;
  next_dates: string[]; // próximas fechas (hasta 3) desde mañana
  pending_count: number; // ocurrencias por confirmar
  created_at: string;
  updated_at: string;
}

// POST /api/recurring/templates. Validación por tipo (VALIDATION_ERROR): gasto y
// depósito → account_id; compra → card_id; traspaso → account_id + to_account_id
// distintos. mode 'auto' exige amount. Cuenta/tarjeta archivada → 409.
export interface CreateRecurringTemplateRequest {
  kind: RecurringKind;
  account_id?: string;
  to_account_id?: string;
  card_id?: string;
  plan_id?: string; // Fase 8b-1: aportación a meta (sin cuenta, tarjeta ni categoría)
  description: string;
  amount: number | null;
  category?: TransactionCategory | IncomeCategory | null;
  cashback_percentage?: number | null;
  frequency: RecurringFrequency;
  interval_months?: number | null;
  start_date: string;
  end_type: RecurringEndType;
  end_date?: string | null;
  max_occurrences?: number | null;
  mode: RecurringMode;
}

// PATCH /api/recurring/templates/:id — el tipo no cambia; afecta solo lo futuro.
export type UpdateRecurringTemplateRequest = Partial<Omit<CreateRecurringTemplateRequest, 'kind'>>;

// POST /api/recurring/preview — próximas fechas de una regla (las reglas solo viven en el servidor).
export interface RecurringPreviewRequest {
  frequency: RecurringFrequency;
  interval_months?: number | null;
  start_date: string;
  end_type: RecurringEndType;
  end_date?: string | null;
  max_occurrences?: number | null;
  from?: string; // por omisión, hoy
  count?: number; // 1–24, por omisión 5
}
export interface RecurringPreviewResponse {
  dates: string[];
}

export interface RecurringOccurrence {
  id: string;
  template_id: string;
  due_date: string;
  status: OccurrenceStatus;
  amount: string | null; // monto registrado
  movement_date: string | null; // fecha con la que se registró (editable al confirmar)
  resolved_at: string | null;
  failure: { code: string; message: string } | null; // automático que falló
  movement: { source: MovementSource; id: string } | null; // null: aún no o se borró
  contribution_id: string | null; // Fase 8b-1: aportación creada (plantilla de meta)
}

export interface PendingOccurrence extends RecurringOccurrence {
  template: RecurringTemplate;
}

// GET /api/recurring/occurrences?status=pending (por confirmar, de la más antigua a la más nueva).
export interface PendingOccurrencesResponse {
  items: PendingOccurrence[];
}

export interface RecurringVariableStats {
  count: number; // montos registrados
  last: string;
  avg_last_6: string;
  min: string;
  max: string;
}

// GET /api/recurring/templates/:id
export interface RecurringTemplateDetail extends RecurringTemplate {
  occurrences: RecurringOccurrence[]; // historial, de la más reciente (hasta 60)
  variable_stats: RecurringVariableStats | null; // solo variables con al menos un monto
}

// POST /api/recurring/templates/:id/occurrences/:date/confirm (Idempotency-Key opcional).
// Crea la ocurrencia si aún no se generó (confirmación sin conexión desde el aviso).
// amount: obligatorio si la plantilla es variable (si es fija, por omisión su monto).
// date: fecha del movimiento (por omisión, la de la ocurrencia). Ya resuelta → 409
// ALREADY_CONFIRMED (sin duplicar). Plantilla pausada o archivada → 409 TEMPLATE_PAUSED.
// Errores del registro: los de siempre (INSUFFICIENT_FUNDS, CARD_ARCHIVED, …).
export interface ConfirmOccurrenceRequest {
  amount?: number;
  date?: string;
}
export interface ConfirmOccurrenceResponse {
  occurrence: RecurringOccurrence;
}

// POST /api/recurring/templates/:id/occurrences/:date/skip (Idempotency-Key opcional).
// Ya resuelta → 409 ALREADY_CONFIRMED.
export interface SkipOccurrenceResponse {
  occurrence: RecurringOccurrence;
}

// Sección del paquete de sincronización (Fase 8a-1, opcional para el cliente).
export interface SyncRecurringSection {
  templates: RecurringTemplate[]; // activas y pausadas (no archivadas)
  pending: PendingOccurrence[];
}

// ─────────────── Recurrentes detectados (Fase 12-3) ───────────────
// El servidor busca en los últimos 6 meses gastos, depósitos y compras sin vínculo (no
// recurrentes, traspasos, pagos de tarjeta o préstamo, rentas, dividendos, trabajos ni
// inversiones) que se repiten: misma descripción normalizada y misma cuenta o tarjeta, ≥ 3
// veces, montos dentro de ±10 % de la mediana e intervalo semanal, quincenal o mensual.
// Las sugerencias NUNCA crean nada: aceptar devuelve el prellenado del formulario.
export type SuggestionFrequency = Extract<RecurringFrequency, 'weekly' | 'biweekly' | 'semimonthly' | 'monthly'>;
export type SuggestionDirection = 'expense' | 'income';

export interface RecurringSuggestionOccurrence {
  source: MovementSource;
  id: string;
  date: string; // YYYY-MM-DD
  amount: string;
  description: string; // tal como se registró
}

export interface RecurringSuggestion {
  id: string;
  direction: SuggestionDirection; // gasto (débito o tarjeta) o ingreso (depósito)
  source: MovementSource;
  account: RecurringRef | null; // débito
  card: RecurringRef | null; // tarjeta
  description: string; // la más reciente, tal como se registró
  frequency: SuggestionFrequency;
  amount: string; // mediana
  next_date: string; // próxima fecha estimada
  category: TransactionCategory | IncomeCategory | null; // la más frecuente
  occurrences: RecurringSuggestionOccurrence[]; // las que la originan (de la más reciente a la más antigua)
  first_seen_at: string; // ISO: cuándo apareció por primera vez
}

/** GET /api/recurring/suggestions — pendientes (las que ya coinciden con una plantilla no salen). */
export interface RecurringSuggestionsResponse {
  suggestions: RecurringSuggestion[];
  last_scan_at: string | null; // ISO de la última búsqueda de este usuario
}

/** POST /api/recurring/suggestions/scan — «Buscar ahora». */
export interface ScanRecurringSuggestionsResponse extends RecurringSuggestionsResponse {
  new_count: number; // sugerencias que aparecieron en esta búsqueda
}

/** GET /api/recurring/suggestions/:id/template — aceptar: prellenado del formulario (no crea nada). */
export interface RecurringSuggestionTemplateResponse {
  template: CreateRecurringTemplateRequest;
}

/** POST /api/recurring/suggestions/:id/dismiss — descartada no vuelve a aparecer nunca. */
export interface DismissRecurringSuggestionResponse {
  id: string;
  dismissed: true;
}
