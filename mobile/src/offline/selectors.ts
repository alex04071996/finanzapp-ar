import type {
  CreditCard,
  CreditCycleWithBalance,
  CreditTransaction,
  DebitAccount,
  MovementDto,
  SummaryResponse,
  SyncBundleResponse,
  UnreadNotificationsResponse,
} from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-2 — lectura SIN servidor: del paquete de sync (GET /api/sync/bundle) a
// los tipos que ya usan las pantallas. Funciones puras. Solo se deriva lo que
// sale EXACTO del paquete (prueba de igualdad contra las respuestas en línea con
// datos de dev: selectors.consistency.test.ts); lo demás se marca como "solo en
// línea" (null) y la pantalla lo dice.
// ─────────────────────────────────────────────────────────────────────────

const money2 = (n: number) => n.toFixed(2);
// Suma de importes "1234.56" en centavos enteros (sin errores de coma flotante).
const cents = (s: string) => Math.round(Number(s) * 100);
const fromCents = (c: number) => money2(c / 100);

// ── Crédito ──

// = GET /api/credit/cards (lista), en el mismo orden: por fecha de alta
// (created_at viaja en el overview desde la Fase 6-3; un paquete anterior sin él
// conserva el orden del overview).
export function cardsFromBundle(b: SyncBundleResponse): CreditCard[] {
  return b.credit.items
    .filter((c) => c.archived_at === null)
    .slice()
    .sort((x, y) => (x.created_at ?? '').localeCompare(y.created_at ?? ''))
    .map((c) => {
      const cycle = b.current_cycles.find((cc) => cc.card_id === c.id) ?? null;
      return {
        id: c.id,
        name: c.name,
        cut_off_day: c.cut_off_day,
        payment_due_day: c.payment_due_day,
        reminder_days_before: c.reminder_days_before,
        cashback_balance: c.cashback_balance,
        created_at: c.created_at ?? '',
        archived_at: c.archived_at,
        current_cycle: cycle
          ? { cycle_id: cycle.id, end_date: cycle.end_date, payment_due: cycle.payment_due, total_charged: cycle.total_charged }
          : null,
      };
    });
}

export function cardFromBundle(b: SyncBundleResponse, cardId: string): CreditCard | null {
  return cardsFromBundle(b).find((c) => c.id === cardId) ?? null;
}

// = GET /api/credit/cards/:id/cycles/current (sección idéntica del paquete).
export function currentCycleFromBundle(b: SyncBundleResponse, cardId: string): CreditCycleWithBalance | null {
  return b.current_cycles.find((c) => c.card_id === cardId) ?? null;
}

// = GET /api/credit/transactions?cycleId= — solo para un ciclo ACTUAL (sus
// compras viajan en el paquete). Ciclos anteriores: null ("Disponible en línea").
export function cycleTransactionsFromBundle(b: SyncBundleResponse, cycleId: string): CreditTransaction[] | null {
  const cycle = b.current_cycles.find((c) => c.id === cycleId);
  return cycle ? (cycle.transactions ?? []) : null;
}

// ── Débito ──

// = GET /api/debit/accounts (principales activas). updated_at no viaja en el
// paquete y ninguna pantalla lo muestra.
export function accountsFromBundle(b: SyncBundleResponse): DebitAccount[] {
  return b.debit.items
    .filter((a) => a.archived_at === null)
    .map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      current_balance: a.principal_balance,
      is_sub_account: false,
      parent_id: null,
      created_at: a.created_at,
      updated_at: '',
      investment_config: a.investment_config,
      sub_account: a.excedente
        ? {
            id: a.excedente.id,
            current_balance: a.excedente.balance,
            annual_rate: a.excedente.investment_config?.annual_rate ?? null,
          }
        : null,
      total_balance: a.total_balance,
      archived_at: a.archived_at,
    }));
}

export function accountFromBundle(b: SyncBundleResponse, accountId: string): DebitAccount | null {
  return accountsFromBundle(b).find((a) => a.id === accountId) ?? null;
}

// Movimientos (90 días, formato del feed) en los que participa una cuenta: como
// principal, como contraparte de un traspaso o en alguna parte de la operación.
export function accountMovementsFromBundle(b: SyncBundleResponse, accountId: string): MovementDto[] {
  return b.movements.filter(
    (m) =>
      (m.account.type === 'debit_account' && m.account.id === accountId) ||
      m.counterpart?.id === accountId ||
      m.legs.some((l) => l.account.id === accountId),
  );
}

// Totales del encabezado de Débito (= summary.debit.total_cash/investment/balance).
export interface DebitTotals {
  total_cash: string;
  total_investment: string;
  total_balance: string;
}

export function debitTotalsFromSummary(s: SummaryResponse): DebitTotals {
  return { total_cash: s.debit.total_cash, total_investment: s.debit.total_investment, total_balance: s.debit.total_balance };
}

export function debitTotalsFromBundle(b: SyncBundleResponse): DebitTotals {
  if (b.summary) return debitTotalsFromSummary(b.summary); // Fase 6-3: exacto
  const active = b.debit.items.filter((a) => a.archived_at === null);
  const sum = (type: string) => fromCents(active.filter((a) => a.type === type).reduce((acc, a) => acc + cents(a.total_balance), 0));
  return { total_cash: sum('cash'), total_investment: sum('investment'), total_balance: b.debit.totals.total_balance };
}

// ── Inicio ──

export interface HomeView {
  net_position: string;
  debit_total_balance: string;
  deuda_a_pagar: string;
  deuda_total_credito: string;
  total_cashback: string;
  total_investment: string;
  investment_accounts: number;
  upcoming_payments: { card_id: string; card_name: string; payment_due: string; estimated_amount: string; days_until_due: number }[];
  // Solo en línea (no salen exactos del paquete): null sin servidor.
  gastos_debito_mes: string | null;
  monthly_growth: SummaryResponse['monthly_growth'] | null;
  unread_notifications: number | null;
  // Fase 10a-1: niveles de liquidez (null: servidor < v1.19.0 o paquete sin resumen).
  liquidity: { available: string; term: string; term_accrued_estimate: string; brokers?: string } | null; // 10b: + bolsa
  // Fase 10a-2: patrimonio total (aparte de la posición neta; null: servidor < v1.20.0).
  net_worth: NonNullable<SummaryResponse['net_worth']> | null;
}

export function homeFromSummary(s: SummaryResponse): HomeView {
  return {
    net_position: s.net_position,
    debit_total_balance: s.debit.total_balance,
    deuda_a_pagar: s.credit.deuda_a_pagar,
    deuda_total_credito: s.credit.deuda_total_credito,
    total_cashback: s.credit.total_cashback,
    total_investment: s.debit.total_investment,
    investment_accounts: s.debit.accounts.filter((a) => a.type === 'investment').length,
    upcoming_payments: s.credit.upcoming_payments,
    gastos_debito_mes: s.gastos_debito_mes,
    monthly_growth: s.monthly_growth,
    unread_notifications: s.alerts.unread_notifications,
    liquidity: s.liquidity
      ? { available: s.liquidity.available, term: s.liquidity.term, term_accrued_estimate: s.liquidity.term_accrued_estimate, ...(s.liquidity.brokers !== undefined ? { brokers: s.liquidity.brokers } : {}) }
      : null,
    net_worth: s.net_worth ?? null,
  };
}

// Días de `today` a `date` (ambas YYYY-MM-DD, fechas civiles).
export function daysBetween(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

// `today` = fecha civil del teléfono: los "días para el pago" se recalculan (el
// paquete pudo guardarse días atrás). Fase 6-3: con la sección `summary` el Inicio
// sin conexión es el mismo que en línea (gastos del mes, seguimiento y alertas
// incluidos); sin ella (paquete de un servidor anterior), lo derivable.
export function homeFromBundle(b: SyncBundleResponse, today: string): HomeView {
  if (b.summary) {
    const h = homeFromSummary(b.summary);
    return {
      ...h,
      upcoming_payments: h.upcoming_payments.map((p) => ({ ...p, days_until_due: daysBetween(today, p.payment_due) })),
    };
  }
  const debitTotals = debitTotalsFromBundle(b);
  const activeCards = b.credit.items.filter((c) => c.archived_at === null);
  // Próximos pagos (= summary.credit.upcoming_payments): tarjetas con deuda del
  // ciclo anterior (deuda_a_pagar > 0), con su fecha límite.
  const upcoming = activeCards
    .filter((c) => cents(c.deuda_a_pagar) > 0 && c.proximo_pago?.ciclo === 'anterior')
    .map((c) => ({
      card_id: c.id,
      card_name: c.name,
      payment_due: c.proximo_pago!.date,
      estimated_amount: c.deuda_a_pagar,
      days_until_due: daysBetween(today, c.proximo_pago!.date),
    }))
    .sort((x, y) => x.payment_due.localeCompare(y.payment_due) || x.card_name.localeCompare(y.card_name));
  const deudaTotal = b.credit.totals.deuda_total_con_cuotas;
  return {
    // net_position del Resumen = saldo de débito − deuda total con cuotas.
    net_position: fromCents(cents(b.debit.totals.total_balance) - cents(deudaTotal)),
    debit_total_balance: debitTotals.total_balance,
    deuda_a_pagar: b.credit.totals.deuda_a_pagar,
    deuda_total_credito: deudaTotal,
    total_cashback: b.credit.totals.cashback,
    total_investment: debitTotals.total_investment,
    investment_accounts: b.debit.items.filter((a) => a.archived_at === null && a.type === 'investment').length,
    upcoming_payments: upcoming,
    gastos_debito_mes: null,
    monthly_growth: null,
    unread_notifications: null,
    liquidity: null,
    net_worth: null,
  };
}

// Alertas no leídas guardadas (= GET /api/notifications; solo lectura sin conexión).
export function alertsFromBundle(b: SyncBundleResponse): UnreadNotificationsResponse | null {
  return b.alerts ?? null;
}

// Deuda del ciclo anterior por tarjeta (reparto de pagos pendientes en el Inicio).
export function prevDebtByCardFromBundle(b: SyncBundleResponse | null): Record<string, string> {
  return Object.fromEntries((b?.credit.items ?? []).map((c) => [c.id, c.deuda_a_pagar]));
}
