// ─────────────────────── Bolsa (Fase 10b) ────────────────────────
// Casas de bolsa (efectivo propio, nivel "invertido"), catálogo de instrumentos del
// usuario, operaciones con costo promedio por casa de bolsa e instrumento (sin
// redondear en el servidor; los clientes redondean al mostrar), dividendos y precios.
// Montos de dinero con 2 decimales; títulos y precios con hasta 6; el costo promedio
// con hasta 6.

export type InstrumentType = 'stock' | 'etf' | 'fibra' | 'other';
export type InstrumentMarket = 'BMV' | 'BIVA' | 'SIC';
export type TradeSide = 'buy' | 'sell';
export type PriceSource = 'manual' | 'provider';
export type BrokerCashKind = 'opening' | 'deposit' | 'withdrawal';
export type PriceProviderId = 'manual' | 'databursatil';

export interface InstrumentRef {
  id: string;
  ticker: string;
  name: string | null;
  type: InstrumentType;
  market: InstrumentMarket;
}

export interface InstrumentPriceDto {
  id: string;
  instrument_id: string;
  date: string; // YYYY-MM-DD
  price: string; // hasta 6 decimales
  source: PriceSource;
}

// Fase 10b-1: dividendos esperados de la emisora (sin activar: meses [] y monto null).
export interface InstrumentDividendConfig {
  pays_dividends: boolean;
  dividend_months: number[]; // 1–12
  dividend_day: number; // 1–31 (inexistente en el mes → último día); por omisión 15
  dividend_per_share: string | null; // MXN por título, hasta 6 decimales
}

export interface InstrumentDto extends InstrumentRef, Partial<InstrumentDividendConfig> {
  last_price: InstrumentPriceDto | null;
  has_history: boolean; // operaciones, dividendos o precios
}

export interface PositionDto {
  broker_id: string;
  instrument: InstrumentRef;
  titles: string; // hasta 6 decimales; '0' = posición cerrada
  avg_cost: string; // costo promedio por título (con comisión e IVA), hasta 6 decimales
  cost_basis: string; // costo de lo que se tiene (2 decimales)
  last_price: InstrumentPriceDto | null;
  priced: boolean; // false → market_value = costo (sin precio)
  market_value: string;
  unrealized_gain: string | null; // null sin precio
  realized_gain: string; // acumulada de las ventas (informativa: no es ingreso)
}

export interface BrokerSummary {
  id: string;
  name: string;
  archived: boolean;
  note: string | null;
  cash: string;
  positions_value: string; // valor de mercado (sin precio: costo)
  total: string; // efectivo + posiciones
  dividends_pending: string; // dividendos aún no retirados (parte "rendimiento" disponible)
  realized_gain: string;
  unrealized_gain: string;
  /** Para los valores por omisión del formulario: comisión e IVA de su último trade. */
  last_trade: { date: string; commission: string; vat: string } | null;
  last_used_at: string | null; // ISO: último trade, dividendo o movimiento de efectivo
  has_history: boolean;
}

export interface BrokerTotals {
  cash: string;
  positions_value: string;
  total: string;
  dividends_pending: string;
  realized_gain: string;
  unrealized_gain: string;
  oldest_price_date: string | null; // el precio más antiguo usado en el valor de mercado
  unpriced_count: number; // posiciones abiertas valuadas al costo (sin precio)
}

export interface PriceProviderStatus {
  id: PriceProviderId;
  active: boolean; // false = solo precios manuales
  last_run: { started_at: string; status: 'running' | 'ok' | 'partial' | 'error'; fetched: number } | null;
}

export interface BrokersResponse {
  items: BrokerSummary[];
  positions: PositionDto[]; // abiertas primero; las cerradas (titles '0') conservan la ganancia realizada
  instruments: InstrumentDto[];
  totals: BrokerTotals;
  provider: PriceProviderStatus;
  expected_dividends?: ExpectedDividendsResponse; // Fase 10b-1 (servidor < v1.22.0: ausente)
}

export interface TradeDto {
  id: string;
  broker_id: string;
  instrument: InstrumentRef;
  side: TradeSide;
  date: string;
  titles: string;
  price: string;
  commission: string; // hasta 4 decimales
  vat: string;
  opening: boolean; // "ya la tenía": no movió el efectivo
  total: string; // compra: costo (títulos × precio + comisión + IVA); venta: neto recibido
  realized_gain: string | null; // solo ventas
  note: string | null;
  created_at: string;
}

export interface DividendDto {
  id: string;
  broker_id: string;
  instrument: InstrumentRef | null;
  date: string;
  gross: string | null;
  withheld: string;
  net: string;
  note: string | null;
  created_at: string;
}

export interface BrokerCashMovementDto {
  id: string;
  broker_id: string;
  kind: BrokerCashKind;
  date: string;
  amount: string;
  yield_part: string; // retiro: parte "Rendimientos"
  capital_part: string; // retiro: traspaso de capital
  account: { id: string; name: string; archived: boolean } | null;
  operation_id: string | null;
  note: string | null;
  created_at: string;
}

export interface BrokerDetailResponse {
  broker: BrokerSummary;
  positions: PositionDto[];
  trades: TradeDto[]; // más recientes primero
  dividends: DividendDto[];
  cash_movements: BrokerCashMovementDto[];
  prices: InstrumentPriceDto[]; // de los instrumentos de esta casa de bolsa (más recientes primero, hasta 200)
}

// ── Requests ──
export interface CreateBrokerRequest {
  name: string;
  opening_cash?: number; // efectivo que ya estaba en la casa de bolsa (sin salida del banco)
  date?: string; // del efectivo inicial; por omisión hoy
  note?: string | null;
}
export interface UpdateBrokerRequest {
  name?: string;
  note?: string | null;
}
export interface BrokerDepositRequest {
  account_id: string;
  amount: number;
  date?: string;
  note?: string | null;
}
export interface BrokerWithdrawalRequest {
  account_id: string;
  amount: number;
  /** Parte "Rendimientos": por omisión mín(monto, dividendos pendientes); solo se puede bajar. */
  yield_part?: number;
  date?: string;
  note?: string | null;
}
export interface CreateInstrumentRequest {
  ticker: string;
  name?: string | null;
  type?: InstrumentType; // por omisión stock
  market?: InstrumentMarket; // por omisión BMV
  // Fase 10b-1 (opcionales): con pays_dividends = true, meses y monto son obligatorios.
  pays_dividends?: boolean;
  dividend_months?: number[];
  dividend_day?: number;
  dividend_per_share?: number | null;
}
export type UpdateInstrumentRequest = Partial<CreateInstrumentRequest>;
export interface CreateTradeRequest {
  instrument_id?: string; // o `instrument` para darla de alta en el mismo paso
  instrument?: CreateInstrumentRequest;
  side: TradeSide;
  date?: string;
  titles: number;
  price: number;
  commission?: number;
  vat?: number;
  opening?: boolean;
  note?: string | null;
}
export interface CreateDividendRequest {
  instrument_id?: string | null;
  date?: string;
  gross?: number | null;
  withheld?: number;
  net: number;
  note?: string | null;
}
export interface SetInstrumentPriceRequest {
  date?: string;
  price: number;
}
export interface BrokerMutationResponse {
  message: string;
  broker: BrokerSummary;
}

// ─────────── Dividendos esperados (Fase 10b-1) ───────────
// Se calculan (no se guardan): una ocurrencia por casa de bolsa con títulos > 0 en la
// emisora en la fecha estimada. Estimado = títulos × monto por título. Confirmar abona
// el neto real al efectivo de la casa (regla de la 10b: no es ingreso hasta el retiro);
// omitir no crea movimiento. Clave estable: "<broker_id>:<instrument_id>:<YYYY-MM>".
export interface ExpectedDividendDto {
  key: string;
  broker: { id: string; name: string };
  instrument: InstrumentRef;
  month: string; // YYYY-MM
  due_date: string; // fecha estimada (YYYY-MM-DD)
  titles: string; // en la fecha estimada (hasta 6 decimales)
  per_share: string; // hasta 6 decimales
  estimated: string; // 2 decimales
  due: boolean; // true = por confirmar (fecha ≤ hoy); false = próximo
}
export interface ExpectedDividendsResponse {
  pending: ExpectedDividendDto[]; // por confirmar (más antiguos primero)
  upcoming: ExpectedDividendDto[]; // próximos 60 días (sin acciones)
}
export interface ConfirmExpectedDividendRequest {
  instrument_id: string;
  month: string; // YYYY-MM
  net: number; // neto real (los clientes lo prellenan con el estimado)
  gross?: number | null;
  withheld?: number;
  date?: string; // por omisión la fecha estimada; nunca futura
  note?: string | null;
}
export interface SkipExpectedDividendRequest {
  instrument_id: string;
  month: string;
}
export interface ExpectedDividendResolutionResponse extends BrokerMutationResponse {
  status: 'confirmed' | 'skipped';
  dividend_id: string | null;
}
