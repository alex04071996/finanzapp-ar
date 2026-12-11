// ─────────────── Inmuebles, avalúos y rentas (Fase 10a-2) ───────────────
// Nivel "no financiero" del patrimonio. Valor vigente = el avalúo más reciente.
// Compra, venta y depósitos en garantía NO son ingreso ni gasto; la renta es un
// depósito "Rentas" (plantilla recurrente que SIEMPRE se confirma) y los gastos
// ligados conservan su categoría. Gestión en la web; el móvil lee y confirma rentas.

export type PropertyType = 'casa' | 'departamento' | 'terreno' | 'local' | 'otro';
export type PropertyStatus = 'active' | 'sold';
export type ValuationSource = 'appraisal' | 'own_estimate';
export type RentalContractStatus = 'active' | 'ended';

export interface PropertyAccountRef {
  id: string;
  name: string;
  archived: boolean;
}

export interface PropertyValuation {
  id: string;
  date: string;
  value: string;
  source: ValuationSource;
  note: string | null;
  is_initial: boolean; // la del alta (no se borra)
}

/** Préstamo recibido vinculado (hipoteca). */
export interface PropertyLoanRef {
  id: string;
  name: string; // acreedor
  status: string; // LoanStatus
  outstanding: string; // saldo vigente
}

export interface RentalDepositState {
  amount: string | null; // pactado
  received_at: string | null;
  received: string | null;
  settled_at: string | null; // devuelto (total o en parte)
  returned: string | null;
  retained: string | null; // ingreso "Rentas"
  held: string; // por devolver = recibido − devuelto − retenido (pasivo)
}

export interface RentalContract {
  id: string;
  property_id: string;
  tenant: string;
  amount: string;
  payment_day: number;
  account: PropertyAccountRef; // destino fijo de la renta
  start_date: string;
  end_date: string | null;
  status: RentalContractStatus;
  ended_at: string | null;
  template_id: string | null; // plantilla recurrente de la renta
  deposit: RentalDepositState;
  note: string | null;
}

/** Renta cobrada (ocurrencia confirmada) o por confirmar. */
export interface PropertyRentItem {
  contract_id: string;
  template_id: string;
  due_date: string;
  status: 'por_confirmar' | 'confirmada' | 'omitida';
  amount: string | null; // cobrado (confirmada)
  movement_date: string | null;
}

/** Gasto ligado (débito o tarjeta) con su categoría. */
export interface PropertyExpenseItem {
  source: 'debit' | 'credit';
  id: string;
  date: string;
  description: string;
  amount: string;
  category: string | null;
}

export interface PropertyProfitability {
  from: string;
  to: string;
  days: number;
  rents: string; // Σ rentas cobradas (y retenido de depósitos) en el periodo
  expenses: string; // Σ gastos ligados en el periodo
  net: string; // rentas − gastos
  annual_yield: string | null; // % = neto anualizado ÷ valor vigente (null sin valor)
}

export interface Property {
  id: string;
  name: string;
  type: PropertyType;
  location: string | null;
  purchase_date: string;
  purchase_price: string;
  purchase_outflow: string | null; // salida registrada al comprar (enganche/pago)
  purchase_account: PropertyAccountRef | null;
  status: PropertyStatus;
  sold_at: string | null;
  sale_price: string | null;
  sale_account: PropertyAccountRef | null;
  gain: string | null; // venta − compra (solo informativa)
  current_value: string; // avalúo más reciente
  current_value_date: string;
  loans_outstanding: string; // Σ saldo de los préstamos vinculados
  equity: string; // valor vigente − saldo de los préstamos vinculados
  active_contract: RentalContract | null;
  deposits_held: string; // Σ depósitos por devolver de sus contratos
  has_history: boolean; // false → se puede borrar
  note: string | null;
  created_at: string;
}

/** GET /api/properties */
export interface PropertiesResponse {
  items: Property[]; // activos primero (por nombre), luego vendidos (más recientes)
  totals: {
    value: string; // Σ valor vigente de los activos (= liquidity.non_financial)
    loans_outstanding: string;
    equity: string;
    deposits_held: string;
    active_count: number;
  };
}

/** GET /api/properties/:id?from=&to= (rentabilidad: por omisión los últimos 12 meses) */
export interface PropertyDetailResponse {
  property: Property;
  valuations: PropertyValuation[]; // por fecha ascendente
  loans: PropertyLoanRef[];
  contracts: RentalContract[]; // activos primero
  rents: PropertyRentItem[]; // más recientes primero (incluye por confirmar)
  expenses: PropertyExpenseItem[]; // más recientes primero
  profitability: PropertyProfitability;
}

export interface CreatePropertyRequest {
  name: string;
  type: PropertyType;
  location?: string | null;
  purchase_date: string; // hoy o antes
  purchase_price: number;
  /** Avalúo inicial (por omisión: fecha de compra y fuente avalúo). */
  initial_valuation: { value: number; date?: string; source?: ValuationSource; note?: string | null };
  /** Salida opcional desde una cuenta (enganche/pago): property_purchase (PF1; no es gasto). */
  outflow?: { account_id: string; amount: number } | null;
  note?: string | null;
}

/** PATCH /api/properties/:id — solo datos descriptivos. */
export interface UpdatePropertyRequest {
  name?: string;
  type?: PropertyType;
  location?: string | null;
  note?: string | null;
}

/** POST /api/properties/:id/valuations */
export interface CreateValuationRequest {
  date: string; // hoy o antes, ≥ compra
  value: number;
  source?: ValuationSource;
  note?: string | null;
}

/** POST /api/properties/:id/sell — no se deshace. */
export interface SellPropertyRequest {
  date: string; // hoy o antes, ≥ compra
  price: number;
  account_id: string; // destino (property_sale: no es ingreso)
}

/** PUT /api/loans/:id/property — vincular (o desvincular con null) un préstamo recibido. */
export interface LinkLoanPropertyRequest {
  property_id: string | null;
}

/** POST /api/properties/:id/contracts — crea el contrato y su plantilla de renta (siempre confirmar). */
export interface CreateRentalContractRequest {
  tenant: string;
  amount: number;
  payment_day: number; // 1–31
  account_id: string;
  start_date: string;
  end_date?: string | null;
  deposit_amount?: number | null;
  note?: string | null;
}

/** PATCH /api/rental-contracts/:id — monto y fin rigen para lo futuro. */
export interface UpdateRentalContractRequest {
  tenant?: string;
  amount?: number;
  end_date?: string | null;
  note?: string | null;
}

/** POST /api/rental-contracts/:id/end */
export interface EndRentalContractRequest {
  date: string; // hoy o antes
}

/** POST /api/rental-contracts/:id/deposit/receive — entra a la cuenta del contrato (pasivo). */
export interface ReceiveDepositRequest {
  date: string;
  amount: number;
  account_id?: string; // por omisión, la del contrato
}

/** POST /api/rental-contracts/:id/deposit/return — devuelve todo o parte; lo no devuelto queda como ingreso "Rentas". */
export interface ReturnDepositRequest {
  date: string;
  returned: number; // 0 … recibido
  account_id?: string;
}

/** Desglose del patrimonio total (Fase 10a-2). */
export interface NetWorthBreakdown {
  total: string;
  available: string; // débito
  term: string; // a plazo
  receivable: string; // préstamos otorgados por cobrar
  properties: string; // valor vigente de los inmuebles activos
  loans_received: string; // saldo de los préstamos recibidos
  cards: string; // deuda total de crédito (con cuotas futuras)
  deposits_held: string; // depósitos en garantía por devolver
  // Fase 10b (opcionales: servidores < v1.21.0 no los mandan).
  liquidity_net?: string; // = available − cards
  broker_cash?: string; // efectivo en casas de bolsa
  stocks?: string; // acciones a valor de mercado (sin precio: costo)
  stocks_price_date?: string | null; // el precio más antiguo usado
  stocks_unpriced?: number; // posiciones valuadas al costo
  jobs_receivable?: string; // Fase 11-1: por cobrar de trabajos abiertos (ya sumado en total; opcional < v1.23.0)
}

/** Punto de la evolución: la foto del día 1 de cada mes (NULL = sin dato: anterior a v1.20.0) y, al final, hoy en vivo. */
export interface NetWorthPoint {
  month: string; // YYYY-MM
  date: string; // día 1 del mes (foto) o hoy (en vivo)
  net_worth: string | null;
  live: boolean;
}

/** GET /api/summary/net-worth — evolución mensual (hasta 24 fotos del día 1 + hoy). */
export interface NetWorthHistoryResponse {
  current: NetWorthBreakdown;
  points: NetWorthPoint[]; // ascendente; el último = hoy (live)
}
