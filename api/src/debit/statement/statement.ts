import { DebitTxType, Prisma } from '@prisma/client';
import { signedAmount } from '../../snapshots/daily-reconstruct';

// ─────────────────────────────────────────────────────────────────────────
// Estado de cuenta de débito (Fase 3c-3) — cálculo PURO del cuadre.
//
// Saldos inicial y final: la FOTO diaria (daily_account_balances) del cierre
// del día anterior a `from` y del día `to` (o el saldo actual si `to` = hoy).
// Una foto es el saldo tal como estaba al tomarla, así que el cuadre
//
//     inicial + Σ movimientos del periodo = final
//
// puede no cumplirse por dos causas legítimas, que se reportan por separado:
//   1. Conciliaciones del corte mensual: el corte fija el saldo reportado SIN
//      generar movimiento (monthly_reconciliation.difference).
//   2. Cambios posteriores a la foto: movimientos registrados con fecha
//      anterior, editados o borrados después de tomarla. Se miden comparando
//      cada foto con el saldo de ese día recalculado con el historial actual
//      (la misma reconstrucción que usa el job diario).
// Lo que quede después de ambas es la "diferencia sin explicar" (debe ser 0).
// ─────────────────────────────────────────────────────────────────────────

const ZERO = new Prisma.Decimal(0);

// auto/late/reconstructed = daily_snapshots.source de la foto usada;
// history = no hay foto ese día (se usa el historial); live = saldo actual;
// not_created = la cuenta aún no existía (saldo 0).
export type PointSource = 'auto' | 'late' | 'reconstructed' | 'history' | 'live' | 'not_created';

export const POINT_SOURCE_LABELS: Record<PointSource, string> = {
  auto: 'Foto diaria automática',
  late: 'Foto reconstruida (no se tomó a tiempo ese día)',
  reconstructed: 'Foto reconstruida (histórico anterior a las fotos diarias)',
  history: 'Sin foto ese día: calculado con el historial actual',
  live: 'Saldo actual',
  not_created: 'La cuenta aún no existía',
};

export interface PointBalance {
  date: Date; // día del cierre (date-only)
  reported: Prisma.Decimal; // el saldo que usa el estado (foto, historial o actual)
  history: Prisma.Decimal; // ese mismo día recalculado con el historial actual
  source: PointSource;
}

// Movimientos del periodo YA ordenados (fecha, creación).
export interface StatementMovement {
  type: DebitTxType;
  amount: Prisma.Decimal; // monto real de la fila (positivo)
}

export const INFLOW_TYPES: DebitTxType[] = [DebitTxType.deposit, DebitTxType.interest, DebitTxType.transfer_in, DebitTxType.loan_disbursement, DebitTxType.loan_collection, DebitTxType.term_close, DebitTxType.property_sale, DebitTxType.security_deposit_in, DebitTxType.broker_withdrawal, DebitTxType.credit_payment_reversal];
export const OUTFLOW_TYPES: DebitTxType[] = [DebitTxType.expense, DebitTxType.transfer_out, DebitTxType.credit_payment, DebitTxType.loan_payment, DebitTxType.loan_given, DebitTxType.term_open, DebitTxType.property_purchase, DebitTxType.security_deposit_out, DebitTxType.broker_deposit, DebitTxType.job_refund];

export const DEBIT_TX_LABELS: Record<DebitTxType, string> = {
  deposit: 'Depósito',
  interest: 'Rendimiento',
  transfer_in: 'Traspaso recibido',
  expense: 'Gasto',
  transfer_out: 'Traspaso enviado',
  credit_payment: 'Pago de tarjeta',
  loan_disbursement: 'Desembolso de préstamo', // Fase 9-1
  loan_payment: 'Pago de préstamo',
  loan_given: 'Préstamo otorgado', // Fase 9-2
  loan_collection: 'Cobro de préstamo',
  term_open: 'Apertura de inversión a plazo', // Fase 10a-1
  term_close: 'Capital de inversión a plazo',
  property_purchase: 'Compra de inmueble', // Fase 10a-2 (no es gasto)
  property_sale: 'Venta de inmueble', // Fase 10a-2 (no es ingreso)
  security_deposit_in: 'Depósito en garantía recibido',
  security_deposit_out: 'Depósito en garantía devuelto',
  broker_deposit: 'Depósito a casa de bolsa', // Fase 10b (traspaso; no es gasto)
  broker_withdrawal: 'Retiro de casa de bolsa (capital)', // Fase 10b (no es ingreso)
  credit_payment_reversal: 'Anulación de pago de tarjeta', // Fase 12-1 (ni ingreso ni gasto)
  job_refund: 'Devolución de venta o trabajo', // Fase 12-1 (resta del ingreso)
};

export interface StatementResult {
  byType: Record<DebitTxType, Prisma.Decimal>;
  inflows: Prisma.Decimal;
  outflows: Prisma.Decimal;
  calculated: Prisma.Decimal; // inicial + entradas − salidas
  difference: Prisma.Decimal; // final − calculado
  reconciliations: Prisma.Decimal; // Σ diferencias del corte del periodo
  afterPhoto: Prisma.Decimal; // (final − su historial) − (inicial − su historial)
  unexplained: Prisma.Decimal; // difference − reconciliations − afterPhoto
  running: Prisma.Decimal[]; // saldo corrido tras cada movimiento (mismo orden)
}

export function computeStatement(
  opening: PointBalance,
  closing: PointBalance,
  movements: StatementMovement[],
  reconciliationDiffs: Prisma.Decimal[],
): StatementResult {
  const byType = Object.fromEntries(
    [...INFLOW_TYPES, ...OUTFLOW_TYPES].map((t) => [t, ZERO]),
  ) as Record<DebitTxType, Prisma.Decimal>;
  const running: Prisma.Decimal[] = [];
  let bal = opening.reported;
  for (const m of movements) {
    byType[m.type] = byType[m.type].plus(m.amount);
    bal = bal.plus(signedAmount(m.type, m.amount));
    running.push(bal);
  }
  const inflows = INFLOW_TYPES.reduce((a, t) => a.plus(byType[t]), ZERO);
  const outflows = OUTFLOW_TYPES.reduce((a, t) => a.plus(byType[t]), ZERO);
  const calculated = opening.reported.plus(inflows).minus(outflows);
  const difference = closing.reported.minus(calculated);
  const reconciliations = reconciliationDiffs.reduce((a, d) => a.plus(d), ZERO);
  const afterPhoto = closing.reported.minus(closing.history).minus(opening.reported.minus(opening.history));
  return {
    byType,
    inflows,
    outflows,
    calculated,
    difference,
    reconciliations,
    afterPhoto,
    unexplained: difference.minus(reconciliations).minus(afterPhoto),
    running,
  };
}

// Saldo de un día del grupo (principal + excedente) a partir de la foto, si la hay.
//  - photoSource: daily_snapshots.source del usuario ese día (null = no hay foto).
//  - photoBalances: filas de daily_account_balances del grupo ese día.
//  - history: saldo del grupo ese día reconstruido con el historial actual.
//  - existed: la cuenta ya existía ese día (fecha civil de creación ≤ día).
export function pointFromPhoto(
  date: Date,
  photoSource: 'auto' | 'late' | 'reconstructed' | null,
  photoBalances: Prisma.Decimal[],
  history: Prisma.Decimal,
  existed: boolean,
): PointBalance {
  if (photoSource) {
    const reported = photoBalances.reduce((a, b) => a.plus(b), ZERO);
    const source: PointSource = !existed && photoBalances.length === 0 ? 'not_created' : photoSource;
    return { date, reported, history, source };
  }
  return { date, reported: history, history, source: existed ? 'history' : 'not_created' };
}
