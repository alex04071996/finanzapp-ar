import type {
  BrokerCashKind,
  IncomeCategory,
  InstrumentMarket,
  InstrumentType,
  MovementCategory,
  PriceSource,
  JobKind,
  JobStatus,
  PropertyStatus,
  PropertyType,
  RentalContractStatus,
  TermInvestmentStatus,
  TermInvestmentType,
  TradeSide,
  TransactionCategory,
  ValuationSource,
} from '@finanzapp/contracts';

// Fase 7a-1 — COPIA de las etiquetas de @finanzapp/labels (packages/labels) para
// el Excel: el API no puede importar ese paquete (el `nest build` movería su
// rootDir). web/src/lib/labels.test.ts verifica que sean idénticas.
// Archivo puro (sin Nest ni Prisma) para que esa prueba lo pueda importar.
export const EXPENSE_CATEGORY_LABELS: Record<TransactionCategory, string> = {
  SUPERMERCADO: 'Supermercado',
  RESTAURANTES_CAFES: 'Restaurantes y Cafés',
  TRANSPORTE: 'Transporte',
  SALUD_FARMACIA: 'Salud y Farmacia',
  ENTRETENIMIENTO: 'Entretenimiento',
  SUSCRIPCIONES: 'Suscripciones',
  HOGAR_SERVICIOS: 'Hogar y Servicios',
  ROPA_CALZADO: 'Ropa y Calzado',
  TECNOLOGIA: 'Tecnología',
  VIAJES: 'Viajes',
  EDUCACION: 'Educación',
  DEPORTES_BIENESTAR: 'Deportes y Bienestar',
  INVERSION_AHORRO: 'Inversión y Ahorro',
  TRANSFERENCIA: 'Transferencia',
  COMISIONES_INTERESES: 'Comisiones e intereses',
  OTROS: 'Otros',
};

export const INCOME_CATEGORY_LABELS: Record<IncomeCategory, string> = {
  NOMINA: 'Nómina',
  TRABAJO_INDEPENDIENTE: 'Trabajo independiente',
  REEMBOLSO: 'Reembolso',
  VENTA: 'Venta',
  REGALO: 'Regalo',
  OTRO_INGRESO: 'Otro ingreso',
  RENTAS: 'Rentas', // Fase 10a-2
};

export const CATEGORY_LABELS: Record<MovementCategory, string> = {
  ...EXPENSE_CATEGORY_LABELS,
  ...INCOME_CATEGORY_LABELS,
  RENDIMIENTOS: 'Rendimientos',
};

export const UNCATEGORIZED_LABEL = 'Sin categoría';

export function isExpenseCategory(v: unknown): v is TransactionCategory {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(EXPENSE_CATEGORY_LABELS, v);
}

export function isIncomeCategory(v: unknown): v is IncomeCategory {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(INCOME_CATEGORY_LABELS, v);
}

// Fase 10a-1 — inversiones a plazo.
export const TERM_TYPE_LABELS: Record<TermInvestmentType, string> = {
  AL_VENCIMIENTO: 'Al vencimiento',
  DESCUENTO: 'A descuento (CETES)',
};

export const TERM_STATUS_LABELS: Record<TermInvestmentStatus, string> = {
  active: 'Activa',
  matured: 'Vencida',
  withdrawn: 'Retirada',
};

// Fase 10a-2 — inmuebles.
export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  casa: 'Casa',
  departamento: 'Departamento',
  terreno: 'Terreno',
  local: 'Local',
  otro: 'Otro',
};

export const PROPERTY_STATUS_LABELS: Record<PropertyStatus, string> = {
  active: 'Activo',
  sold: 'Vendido',
};

export const VALUATION_SOURCE_LABELS: Record<ValuationSource, string> = {
  appraisal: 'Avalúo',
  own_estimate: 'Estimación propia',
};

export const RENTAL_STATUS_LABELS: Record<RentalContractStatus, string> = {
  active: 'Vigente',
  ended: 'Terminado',
};

// Fase 10b — bolsa.
export const INSTRUMENT_TYPE_LABELS: Record<InstrumentType, string> = {
  stock: 'Acción',
  etf: 'ETF',
  fibra: 'FIBRA',
  other: 'Otro',
};

export const INSTRUMENT_MARKET_LABELS: Record<InstrumentMarket, string> = {
  BMV: 'BMV',
  BIVA: 'BIVA',
  SIC: 'SIC',
};

export const TRADE_SIDE_LABELS: Record<TradeSide, string> = {
  buy: 'Compra',
  sell: 'Venta',
};

export const PRICE_SOURCE_LABELS: Record<PriceSource, string> = {
  manual: 'Manual',
  provider: 'Proveedor',
};

export const BROKER_CASH_KIND_LABELS: Record<BrokerCashKind, string> = {
  opening: 'Efectivo inicial',
  deposit: 'Depósito',
  withdrawal: 'Retiro',
};

// Fase 11-1 — ingresos extra.
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  open: 'Abierto',
  collected: 'Cobrado',
  cancelled: 'Cancelado',
};

// Fase 11-2 — tipo de ingreso extra.
export const JOB_KIND_LABELS: Record<JobKind, string> = {
  service: 'Servicio',
  item: 'Artículo',
};

/** Fuente por omisión según el tipo (se puede cambiar). */
export const DEFAULT_SOURCE_BY_KIND: Record<JobKind, IncomeCategory> = {
  service: 'TRABAJO_INDEPENDIENTE',
  item: 'VENTA',
};

/** Fuentes que cuentan como ingreso EXTRA en Estadísticas (con o sin trabajo ligado). */
export const EXTRA_INCOME_CATEGORIES: readonly IncomeCategory[] = ['TRABAJO_INDEPENDIENTE', 'VENTA'];
