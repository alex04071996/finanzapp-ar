import { Prisma, type PrismaClient, type TermInvestment } from '@prisma/client';
import type { TermIsrRateApplied } from '@finanzapp/contracts';
import { dateStr } from '../common/serialize';
import { estimate, type TermTerms } from './term-calc';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — lecturas de las inversiones a plazo que usan otras vistas
// (summary, fotos, proyección) sin depender del módulo de inversiones.
// ─────────────────────────────────────────────────────────────────────────

const ZERO = new Prisma.Decimal(0);
type Db = Pick<PrismaClient, 'termInvestment'>;

export const termsOf = (t: TermInvestment): TermTerms => ({
  type: t.type,
  amount: t.amount,
  titles: t.titles,
  faceValue: t.faceValue,
  annualRate: t.annualRate,
  dayBasis: t.dayBasis,
  startDate: t.startDate,
  maturityDate: t.maturityDate,
});

export const ratesOf = (t: TermInvestment): TermIsrRateApplied[] => (Array.isArray(t.isrRatesApplied) ? (t.isrRatesApplied as unknown as TermIsrRateApplied[]) : []);

/** Capital invertido a plazo (activas) y devengado neto estimado a `today`. */
export async function termPosition(prisma: Db, userId: string, today: Date): Promise<{ term: Prisma.Decimal; accruedNet: Prisma.Decimal }> {
  const rows = await prisma.termInvestment.findMany({ where: { userId, status: 'active' } });
  let term = ZERO;
  let accruedNet = ZERO;
  for (const r of rows) {
    term = term.plus(r.amount);
    accruedNet = accruedNet.plus(estimate(termsOf(r), ratesOf(r), today).accrued_net);
  }
  return { term, accruedNet };
}

/**
 * Vencimientos por mes ('YYYY-MM') de las activas: capital y neto estimado. Las
 * vencidas sin registrar caen en el mes de `today` (aún no regresa el dinero).
 */
export async function maturitiesByMonth(prisma: Db, userId: string, today: Date): Promise<Map<string, { capital: Prisma.Decimal; interest: Prisma.Decimal }>> {
  const rows = await prisma.termInvestment.findMany({ where: { userId, status: 'active' } });
  const out = new Map<string, { capital: Prisma.Decimal; interest: Prisma.Decimal }>();
  const current = dateStr(today).slice(0, 7);
  for (const r of rows) {
    const m = r.maturityDate.getTime() < today.getTime() ? current : dateStr(r.maturityDate).slice(0, 7);
    const e = out.get(m) ?? { capital: ZERO, interest: ZERO };
    e.capital = e.capital.plus(r.amount);
    e.interest = e.interest.plus(estimate(termsOf(r), ratesOf(r), today).net_interest);
    out.set(m, e);
  }
  return out;
}
