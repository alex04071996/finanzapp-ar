// ─────────────── Inversiones a plazo (Fase 10a-1) ───────────────
// Nivel "a plazo" de la liquidez. El devengado y el ISR son ESTIMADOS calculados
// al vuelo (nunca se guardan); al cerrar se captura el monto REAL recibido y ese
// manda. Gestión solo en la web; el móvil las lee (también sin conexión).

export type TermInvestmentType = 'AL_VENCIMIENTO' | 'DESCUENTO';
export type TermInvestmentStatus = 'active' | 'matured' | 'withdrawn';
/** Filtro `status` de GET /api/investments (Fase 12-2: antes duplicado en API y web). */
export type TermStatusFilter = 'active' | 'closed' | 'all';
export type TermDayBasis = 360 | 365;

/** Tasa de ISR de un ejercicio (foto tomada al abrir). `assumed`: el ejercicio no tenía tasa y se usó la del último que sí. */
export interface TermIsrRateApplied {
  year: number;
  rate: string; // % anual sobre el capital
  assumed: boolean;
}

/** ISR estimado de un ejercicio: capital × tasa × días / 365. */
export interface TermIsrSegment {
  year: number;
  days: number;
  rate: string;
  amount: string;
  assumed: boolean;
}

export interface TermEstimate {
  days_total: number; // inicio → vencimiento
  days_elapsed: number; // inicio → hoy (tope: días totales)
  gross_interest: string; // al vencimiento
  isr: string; // al vencimiento (Σ segmentos)
  isr_segments: TermIsrSegment[];
  net_interest: string; // bruto − ISR
  expected_total: string; // capital + neto
  accrued_gross: string; // devengado a hoy (lineal)
  accrued_isr: string;
  accrued_net: string;
}

export interface TermAccountRef {
  id: string;
  name: string;
  archived: boolean;
}

export interface TermInvestment {
  id: string;
  institution: string;
  name: string | null;
  type: TermInvestmentType;
  amount: string; // salió de la cuenta (CETES: precio pagado)
  titles: number | null; // DESCUENTO
  face_value: string | null; // VN por título (DESCUENTO)
  annual_rate: string; // % anual
  day_basis: TermDayBasis;
  start_date: string;
  maturity_date: string;
  days_to_maturity: number; // negativo si ya venció
  source_account: TermAccountRef;
  outflow_recorded: boolean; // false = "ya invertida" (sin salida de la cuenta)
  status: TermInvestmentStatus;
  overdue: boolean; // activa con el vencimiento ya pasado (por registrar)
  isr_rates_applied: TermIsrRateApplied[];
  estimate: TermEstimate; // en las cerradas: el estimado original
  closed_at: string | null;
  received_amount: string | null; // monto REAL recibido
  payout_account: TermAccountRef | null;
  result: string | null; // recibido − capital (negativo = pérdida)
  renewed_from_id: string | null;
  renewed_to_id: string | null;
  has_movements: boolean; // false → se puede borrar
  note: string | null;
  created_at: string;
}

/** GET /api/investments?status=active|closed|all (por omisión all) */
export interface TermInvestmentsResponse {
  items: TermInvestment[]; // activas primero (por vencimiento), luego cerradas (más recientes)
  totals: {
    term: string; // Σ capital de las activas
    accrued_net_estimate: string; // Σ devengado neto estimado a hoy
    active_count: number;
    overdue_count: number;
  };
}

export interface TermInvestmentFields {
  institution: string;
  name?: string | null;
  type: TermInvestmentType;
  amount: number; // CETES: precio pagado (ver POST /investments/quote)
  titles?: number | null;
  face_value?: number | null;
  annual_rate: number;
  day_basis: TermDayBasis;
  start_date: string; // hoy o antes
  maturity_date: string;
  note?: string | null;
}

export interface CreateTermInvestmentRequest extends TermInvestmentFields {
  source_account_id: string;
  /** false = "ya invertida": se registra sin salida de la cuenta (por omisión true). */
  record_outflow?: boolean;
}

/** Mientras está activa. Monto, cuenta o inicio re-enrutan la salida (409 si una cuenta quedaría negativa). */
export type UpdateTermInvestmentRequest = Partial<Omit<TermInvestmentFields, 'type'> & { source_account_id: string }>;

/** POST /api/investments/quote — cálculo para el formulario (no guarda nada). Sin `amount` en CETES → precio sugerido. */
export interface QuoteTermInvestmentRequest {
  type: TermInvestmentType;
  amount?: number | null;
  titles?: number | null;
  face_value?: number | null;
  annual_rate: number;
  day_basis: TermDayBasis;
  start_date: string;
  maturity_date: string;
}
export interface TermQuoteResponse {
  amount: string; // el indicado o el precio sugerido (CETES)
  suggested_price: string | null; // CETES: VN total / (1 + r·d/base)
  isr_rates: TermIsrRateApplied[];
  estimate: TermEstimate;
}

export type TermSettleKind = 'maturity' | 'withdrawal';

/** POST /api/investments/:id/settle — vencimiento (fecha ≥ vencimiento) o retiro anticipado (fecha < vencimiento). */
export interface SettleTermInvestmentRequest {
  kind: TermSettleKind;
  date: string; // hoy o antes
  received_amount: number; // monto REAL recibido (≥ 0)
  payout_account_id?: string; // por omisión, la de origen
}

export type TermReinvestMode = 'capital' | 'capital_interest';

/** POST /api/investments/:id/reinvest — cierra y abre la siguiente en UNA operación. */
export interface ReinvestTermInvestmentRequest {
  kind: TermSettleKind;
  date: string; // cierre = inicio de la nueva
  received_amount: number;
  payout_account_id?: string;
  mode: TermReinvestMode; // capital = el capital anterior; capital_interest = lo recibido
  next: Omit<TermInvestmentFields, 'amount' | 'start_date'>;
}

// ── Tasas de ISR por ejercicio (de la instancia) ──
export interface IsrRate {
  year: number;
  rate: string; // % anual sobre el capital
  updated_at: string;
}
export interface IsrRatesResponse {
  items: IsrRate[]; // por ejercicio ascendente
}
/** PUT /api/investments/isr-rates/:year */
export interface UpsertIsrRateRequest {
  rate: number;
}
