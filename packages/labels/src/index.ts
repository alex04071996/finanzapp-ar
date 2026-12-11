// @finanzapp/labels — etiquetas de categorías (Fase 7a-1). Fuente ÚNICA de los
// textos. La web la importa directo (alias `@finanzapp/labels` en Vite +
// tsconfig paths). Copias probadas (cambia aquí y cópialas):
//  - móvil: mobile/src/constants/categoryLabels.ts (Metro de Expo 56 no lee fuera
//    del proyecto al exportar); prueba: mobile/src/offline/__tests__/categories7a.test.ts;
//  - API: api/src/common/category-labels.ts (el `nest build` movería su rootDir);
//    prueba: web/src/lib/labels.test.ts.
// Solo `import type` del contrato: sin dependencias de runtime.
import type {
  BrokerCashKind,
  IncomeCategory,
  InstrumentMarket,
  InstrumentType,
  JobKind,
  JobStatus,
  MovementCategory,
  PriceSource,
  PropertyStatus,
  PropertyType,
  RentalContractStatus,
  TermInvestmentStatus,
  TermInvestmentType,
  TradeSide,
  TransactionCategory,
  ValuationSource,
} from '@finanzapp/contracts';

export interface CategoryOption<T extends string> {
  value: T;
  label: string;
}

// Categorías de GASTO (compras con tarjeta y gastos de débito), en el orden del enum.
export const EXPENSE_CATEGORY_OPTIONS: CategoryOption<TransactionCategory>[] = [
  { value: 'SUPERMERCADO', label: 'Supermercado' },
  { value: 'RESTAURANTES_CAFES', label: 'Restaurantes y Cafés' },
  { value: 'TRANSPORTE', label: 'Transporte' },
  { value: 'SALUD_FARMACIA', label: 'Salud y Farmacia' },
  { value: 'ENTRETENIMIENTO', label: 'Entretenimiento' },
  { value: 'SUSCRIPCIONES', label: 'Suscripciones' },
  { value: 'HOGAR_SERVICIOS', label: 'Hogar y Servicios' },
  { value: 'ROPA_CALZADO', label: 'Ropa y Calzado' },
  { value: 'TECNOLOGIA', label: 'Tecnología' },
  { value: 'VIAJES', label: 'Viajes' },
  { value: 'EDUCACION', label: 'Educación' },
  { value: 'DEPORTES_BIENESTAR', label: 'Deportes y Bienestar' },
  { value: 'INVERSION_AHORRO', label: 'Inversión y Ahorro' },
  { value: 'TRANSFERENCIA', label: 'Transferencia' },
  { value: 'COMISIONES_INTERESES', label: 'Comisiones e intereses' },
  { value: 'OTROS', label: 'Otros' },
];

// Categorías de INGRESO que el usuario elige (depósitos de débito).
export const INCOME_CATEGORY_OPTIONS: CategoryOption<IncomeCategory>[] = [
  { value: 'NOMINA', label: 'Nómina' },
  { value: 'TRABAJO_INDEPENDIENTE', label: 'Trabajo independiente' },
  { value: 'REEMBOLSO', label: 'Reembolso' },
  { value: 'VENTA', label: 'Venta' },
  { value: 'REGALO', label: 'Regalo' },
  { value: 'OTRO_INGRESO', label: 'Otro ingreso' },
  { value: 'RENTAS', label: 'Rentas' }, // Fase 10a-2
];

// Derivada (no se elige): los rendimientos se clasifican solos.
export const RENDIMIENTOS_LABEL = 'Rendimientos';

export const UNCATEGORIZED_LABEL = 'Sin categoría';

export const CATEGORY_LABELS: Record<MovementCategory, string> = {
  ...(Object.fromEntries(EXPENSE_CATEGORY_OPTIONS.map((o) => [o.value, o.label])) as Record<TransactionCategory, string>),
  ...(Object.fromEntries(INCOME_CATEGORY_OPTIONS.map((o) => [o.value, o.label])) as Record<IncomeCategory, string>),
  RENDIMIENTOS: RENDIMIENTOS_LABEL,
};

const EXPENSE_SET = new Set<string>(EXPENSE_CATEGORY_OPTIONS.map((o) => o.value));
const INCOME_SET = new Set<string>(INCOME_CATEGORY_OPTIONS.map((o) => o.value));

export function isExpenseCategory(v: unknown): v is TransactionCategory {
  return typeof v === 'string' && EXPENSE_SET.has(v);
}

export function isIncomeCategory(v: unknown): v is IncomeCategory {
  return typeof v === 'string' && INCOME_SET.has(v);
}

// Etiqueta tolerante: un valor desconocido (versión más nueva del servidor) no
// rompe la UI; null → "Sin categoría".
export function categoryLabel(v: string | null | undefined): string {
  if (!v) return UNCATEGORIZED_LABEL;
  return (CATEGORY_LABELS as Record<string, string>)[v] ?? v;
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

// Fase 10b-1: meses de pago de dividendos (índice 0 = enero).
// Fase 11-1 — ingresos extra.
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  open: 'Abierto',
  collected: 'Cobrado',
  cancelled: 'Cancelado',
};

/** Fase 11-2 — tipo de ingreso extra. */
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

export const MONTH_SHORT_LABELS: readonly string[] = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const MONTH_LABELS: readonly string[] = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "mar, jun y dic" a partir de meses 1–12. */
export function monthListText(months: readonly number[]): string {
  const names = [...months].sort((a, b) => a - b).map((m) => MONTH_SHORT_LABELS[m - 1] ?? String(m));
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}
