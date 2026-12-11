import type { JobKind } from './jobs';
// ─────────────── Estadísticas de gasto (Fase 7a-2) ───────────────
// Las DEFINICIONES viven solo en el backend (stats/stats-sql.ts):
//  - Gasto = compras con tarjeta por su monto total en la fecha de compra (también
//    a meses) + gastos de débito + ajustes con el banco por interés, comisión o IVA
//    ("Comisiones e intereses"; el cargo suma y el abono resta).
//  - Ingreso = depósitos (por su categoría de ingreso) + rendimientos.
//  - No cuentan: pagos de tarjeta, traspasos, ajustes por bonificación u otro.
//  - Meses calendario por la fecha del movimiento; las cuentas/tarjetas archivadas
//    SÍ cuentan. Montos con 2 decimales (string); porcentajes con 2 decimales.
import type { IncomeCategory } from './categories';
import type { TransactionCategory } from './credit';

export type StatsMonth = string; // YYYY-MM

// Clave de categoría de gasto: 'NONE' = sin categoría.
export type StatsExpenseKey = TransactionCategory | 'NONE';
// Clave de ingreso: 'RENDIMIENTOS' = rendimientos; 'NONE' = depósito sin categoría.
export type StatsIncomeKey = IncomeCategory | 'RENDIMIENTOS' | 'NONE';

// Hueco conocido en los datos (lista fija del backend).
export interface StatsDataGap {
  from: StatsMonth;
  to: StatsMonth;
  message: string;
}

export interface StatsTotals {
  expense: string;
  income: string;
  savings: string; // income − expense
  savings_rate: string | null; // % de los ingresos; null si no hubo ingresos
  credit_expense: string; // compras + "Comisiones e intereses" de las tarjetas
  debit_expense: string; // gastos de débito
  cashback: string; // cashback generado por las compras del mes
}

// Variación contra una referencia: null si la referencia no existe o es 0.
export interface StatsReference {
  amount: string | null; // null = sin referencia (no hay meses previos con datos)
  delta: string | null; // amount actual − referencia
  delta_pct: string | null; // (actual − referencia) / referencia × 100
}

export interface StatsCategoryRow {
  category: StatsExpenseKey;
  amount: string;
  share: string; // % del gasto del mes
  prev: StatsReference; // mes anterior
  avg3: StatsReference; // promedio de los 3 meses completos previos (los que existan)
}

export interface StatsIncomeRow {
  category: StatsIncomeKey;
  amount: string;
  share: string; // % de los ingresos del mes
}

export interface StatsMonthQuality {
  uncategorized_amount: string; // gasto sin categoría
  uncategorized_share: string; // % del gasto
  gaps: StatsDataGap[]; // huecos conocidos que tocan el mes
  // Lo que el corte mensual registró como "gasto no registrado" ese mes (informativo:
  // no se suma al gasto; indica gasto real que falta capturar).
  unregistered_expense: string;
}

// GET /api/stats/month?month=YYYY-MM (por omisión, el mes en curso). Mes futuro o
// inválido → 400 VALIDATION_ERROR.
export interface StatsMonthResponse {
  month: StatsMonth;
  current_month: StatsMonth; // mes en curso (zona de la instancia)
  is_partial: boolean; // el mes analizado es el mes en curso (datos hasta hoy)
  first_month: StatsMonth | null; // primer mes con gasto o ingreso (null = sin datos)
  totals: StatsTotals;
  expense_prev: StatsReference; // gasto total contra el mes anterior
  expense_avg3: StatsReference & { months: number }; // y contra el promedio (meses usados 0–3)
  categories: StatsCategoryRow[]; // gasto por categoría, de mayor a menor (incluye las que bajaron a 0)
  income_categories: StatsIncomeRow[]; // de mayor a menor
  // Fase 11-1: ingreso EXTRA del mes = fuentes Trabajo independiente + Venta (con o sin trabajo ligado)
  // y su % del ingreso total. Opcional: servidores < v1.23.0 no lo mandan.
  extra?: {
    amount: string;
    share: string;
    // Fase 11-2 (opcionales < v1.24.0): el mismo `amount` desglosado (Σ filas = amount).
    // `key` null = lo extra sin trabajo ligado ("Sin trabajo"); en `by_origin`, `key` '' = trabajo sin origen.
    by_kind?: StatsExtraRow<JobKind | null>[];
    by_origin?: StatsExtraRow<string | null>[];
  };
  quality: StatsMonthQuality;
}

/** Fila del desglose del ingreso extra (Fase 11-2): ingreso con la regla del IVA; de mayor a menor. */
export interface StatsExtraRow<K> {
  key: K;
  amount: string;
  share: string; // % del ingreso extra
}

export interface StatsTrendPoint {
  month: StatsMonth;
  is_partial: boolean;
  expense: string;
  income: string;
  savings: string;
  credit_expense: string;
  debit_expense: string;
  cashback: string;
  uncategorized_share: string; // % del gasto sin categoría
  has_gap: boolean; // un hueco conocido toca este mes
  extra_income?: string; // Fase 11-1: ingreso extra del mes (opcional < v1.23.0)
}

// GET /api/stats/trend?to=YYYY-MM&months=12 (to por omisión: mes en curso; months 1–24).
export interface StatsTrendResponse {
  from: StatsMonth;
  to: StatsMonth;
  points: StatsTrendPoint[]; // un punto por mes, del más antiguo al más reciente
  // 5 categorías con más gasto en la ventana ('NONE' puede estar) + 'OTHER' (el resto).
  top_categories: StatsExpenseKey[];
  by_category: { key: StatsExpenseKey | 'OTHER'; values: string[] }[]; // alineado con points
  gaps: StatsDataGap[]; // huecos conocidos dentro de la ventana
}

// GET /api/stats/export?month=YYYY-MM → .xlsx: "Mes" (categorías y variaciones),
// "Tendencia" (12 meses hasta ese mes) y "Calidad".
export type StatsExportQuery = { month?: StatsMonth };
