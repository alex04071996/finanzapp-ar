import { Prisma } from '@prisma/client';
import type {
  SeriesPointSource,
  SeriesRange,
  SummarySeriesAccount,
  SummarySeriesResponse,
} from '@finanzapp/contracts';
import { daysInMonth, dateOnly } from '../common/timezone';
import { money } from '../common/serialize';
import { dayRange } from '../snapshots/daily-reconstruct';

// ─────────────────────────────────────────────────────────────────────────
// Series diarias del dashboard (Fase 3b). Constructor PURO (sin BD).
// Ventana alineada a meses calendario (como la maqueta: "Mes" muestra el mes
// completo con la línea de "hoy" a mitad): from = día 1 del primer mes,
// to = último día del mes en curso. Por día:
//   - antes de hoy → DailySnapshot / DailyAccountBalance (null si no hay foto);
//   - hoy          → valores EN VIVO (source 'live');
//   - después      → null (futuro).
// Huecos siempre null explícito, nunca interpolados. Los sub-apartados se suman
// a su cuenta principal (parent).
// ─────────────────────────────────────────────────────────────────────────

const ZERO = new Prisma.Decimal(0);
const MONTHS: Record<SeriesRange, number> = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 };

export const iso = (d: Date): string => d.toISOString().slice(0, 10);

export function seriesWindow(range: SeriesRange, today: Date): { from: Date; to: Date } {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const from = dateOnly(y, m - (MONTHS[range] - 1), 1);
  const to = dateOnly(y, m, daysInMonth(y, m));
  return { from, to };
}

export interface SeriesSnapshotRow {
  date: Date;
  debitTotal: Prisma.Decimal;
  creditDebtTotal: Prisma.Decimal | null;
  netPosition: Prisma.Decimal | null;
  source: 'auto' | 'late' | 'reconstructed';
}

export interface SeriesAccountRow {
  accountId: string;
  accountName: string;
  parentAccountId: string | null;
  date: Date;
  balance: Prisma.Decimal;
}

export interface SeriesCurrentAccount {
  id: string;
  name: string;
  parentId: string | null;
  currentBalance: Prisma.Decimal;
  archivedAt?: Date | null; // Fix H1
}

export interface SeriesInput {
  range: SeriesRange;
  today: Date;
  snapshots: SeriesSnapshotRow[];
  accountRows: SeriesAccountRow[];
  currentAccounts: SeriesCurrentAccount[];
  live: { creditDebt: Prisma.Decimal; netPosition: Prisma.Decimal };
  expensesByDay: Map<string, Prisma.Decimal>; // iso → Σ gastos de débito del día
}

export function buildSeries(input: SeriesInput): SummarySeriesResponse {
  const { range, today } = input;
  const { from, to } = seriesWindow(range, today);
  const days = dayRange(from, to);
  const todayIso = iso(today);

  const snapByDay = new Map(input.snapshots.map((s) => [iso(s.date), s]));

  // Grupo de una cuenta = su principal (los sub-apartados se suman a él).
  const currentById = new Map(input.currentAccounts.map((a) => [a.id, a]));
  const groupOfRow = (r: SeriesAccountRow): string => r.parentAccountId ?? r.accountId;
  const groupOfCurrent = (a: SeriesCurrentAccount): string => a.parentId ?? a.id;

  // Valores históricos por grupo y día.
  const histByGroup = new Map<string, Map<string, Prisma.Decimal>>();
  const lastNameByGroup = new Map<string, { date: number; name: string }>();
  for (const r of input.accountRows) {
    const g = groupOfRow(r);
    const d = iso(r.date);
    const byDay = histByGroup.get(g) ?? new Map<string, Prisma.Decimal>();
    byDay.set(d, (byDay.get(d) ?? ZERO).plus(r.balance));
    histByGroup.set(g, byDay);
    // Nombre del grupo: el de la fila del propio principal más reciente.
    if (r.accountId === g) {
      const prev = lastNameByGroup.get(g);
      if (!prev || r.date.getTime() > prev.date) lastNameByGroup.set(g, { date: r.date.getTime(), name: r.accountName });
    }
  }

  // Valores en vivo (hoy) por grupo.
  const liveByGroup = new Map<string, Prisma.Decimal>();
  let liveDebit = ZERO;
  for (const a of input.currentAccounts) {
    const g = groupOfCurrent(a);
    liveByGroup.set(g, (liveByGroup.get(g) ?? ZERO).plus(a.currentBalance));
    liveDebit = liveDebit.plus(a.currentBalance);
  }

  const groups = new Set<string>([...histByGroup.keys(), ...liveByGroup.keys()]);
  const accounts: SummarySeriesAccount[] = [...groups].map((g) => {
    const current = currentById.get(g);
    const hist = histByGroup.get(g);
    const values = days.map((day) => {
      const d = iso(day);
      if (d > todayIso) return null;
      if (d === todayIso) {
        const v = liveByGroup.get(g);
        return v === undefined ? null : money(v);
      }
      const v = hist?.get(d);
      return v === undefined ? null : money(v);
    });
    return {
      account_id: g,
      name: current?.name ?? lastNameByGroup.get(g)?.name ?? 'Cuenta eliminada',
      deleted: current === undefined,
      archived: Boolean(current?.archivedAt),
      values,
    };
  });

  // Orden de la leyenda: por el último valor disponible, de mayor a menor.
  const lastValue = (a: SummarySeriesAccount): number => {
    for (let i = a.values.length - 1; i >= 0; i--) {
      const v = a.values[i];
      if (v !== null && v !== undefined) return Number(v);
    }
    return Number.NEGATIVE_INFINITY;
  };
  accounts.sort((a, b) => lastValue(b) - lastValue(a));

  const sources: (SeriesPointSource | null)[] = [];
  const debit: (string | null)[] = [];
  const creditDebt: (string | null)[] = [];
  const net: (string | null)[] = [];
  const expenses: (string | null)[] = [];
  for (const day of days) {
    const d = iso(day);
    if (d > todayIso) {
      sources.push(null);
      debit.push(null);
      creditDebt.push(null);
      net.push(null);
      expenses.push(null);
      continue;
    }
    expenses.push(money(input.expensesByDay.get(d) ?? ZERO));
    if (d === todayIso) {
      sources.push('live');
      debit.push(money(liveDebit));
      creditDebt.push(money(input.live.creditDebt));
      net.push(money(input.live.netPosition));
      continue;
    }
    const s = snapByDay.get(d);
    sources.push(s ? s.source : null);
    debit.push(s ? money(s.debitTotal) : null);
    creditDebt.push(s ? money(s.creditDebtTotal) : null);
    net.push(s ? money(s.netPosition) : null);
  }

  return {
    range,
    from: iso(from),
    to: iso(to),
    today: todayIso,
    dates: days.map(iso),
    sources,
    accounts,
    totals: { debit, credit_debt: creditDebt, net_position: net, debit_expenses: expenses },
  };
}
