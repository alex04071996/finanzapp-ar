import type { RecurringTemplate } from '@finanzapp/contracts';
import type { PendingCounts, PendingOp, PendingType } from './types';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-3 — efecto de los pendientes en los saldos ("Con pendientes: $X") y
// avisos sin bloqueo. Puro, en centavos enteros. Decisión (b): se muestra DEBAJO
// del valor confirmado por el servidor, nunca en su lugar. Cuenta lo `pendiente`
// y `enviando` (lo `por_revisar` no se aplicará hasta corregirlo).
// Reglas replicadas del servidor (aceptadas, con pruebas):
//  - compra a meses: el ciclo actual suma la CUOTA = monto/N redondeada HALF_UP;
//    la deuda total con cuotas suma el monto completo;
//  - pago: se aplica primero a la deuda del ciclo anterior y el resto al actual.
// ─────────────────────────────────────────────────────────────────────────

export const toCents = (s: string | number): number => Math.round(Number(s) * 100);
export const fromCents = (c: number): string => (c / 100).toFixed(2);

// Fase 9-1: el pago de un préstamo confirmado sin conexión saca la cuota de la
// cuenta (como un gasto) pero NO es gasto: no cuenta en el presupuesto.
export type PendingEffect = PendingType | 'loan_payment';

export interface ParsedPending {
  op: PendingOp;
  type: PendingType;
  // Fase 8a-1: lo que hace en los saldos. Igual a `type`, salvo una confirmación
  // recurrente (el tipo de su plantilla) y una omisión (ningún efecto: 'legacy').
  effect: PendingEffect;
  templateId: string | null; // recurrentes
  dueDate: string | null; // recurrentes: fecha de la ocurrencia
  date: string; // YYYY-MM-DD (fecha del movimiento)
  description: string;
  amountCents: number;
  cardId: string | null; // compra / pago
  accountId: string | null; // gasto / depósito / origen del traspaso / cuenta del pago
  toAccountId: string | null; // destino del traspaso
  installments: number | null; // compra a meses
  category: string | null; // Fase 7a-1: categoría elegida (compra, gasto o depósito)
}

type Body = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

// Plantillas recurrentes conocidas (del paquete en caché) para dar efecto a una
// confirmación sin conexión; sin ellas, la confirmación no mueve saldos proyectados.
export type TemplateLookup = (id: string) => RecurringTemplate | undefined;

const RECURRING_ENDPOINT = /^\/api\/recurring\/templates\/([^/]+)\/occurrences\/(\d{4}-\d{2}-\d{2})\/(confirm|skip)$/;

export function parsePending(op: PendingOp, templates?: TemplateLookup): ParsedPending {
  let b: Body = {};
  try {
    b = (JSON.parse(op.body) as Body) ?? {};
  } catch {
    /* cuerpo ilegible: sin efecto en saldos */
  }
  const base = {
    op,
    type: op.type,
    effect: op.type as PendingEffect,
    templateId: null as string | null,
    dueDate: null as string | null,
    date: str(b.transaction_date) ?? op.created_at.slice(0, 10),
    description: str(b.description) ?? '',
    cardId: null,
    accountId: null,
    toAccountId: null,
    installments: null,
    category: str(b.category),
  };
  switch (op.type) {
    case 'credit_purchase':
      return {
        ...base,
        amountCents: toCents(num(b.amount)),
        cardId: str(b.card_id),
        installments: b.is_installment === true ? num(b.total_installments) || null : null,
      };
    case 'card_payment': {
      const m = /^\/api\/credit\/cards\/([^/]+)\/payment$/.exec(op.endpoint);
      return {
        ...base,
        description: base.description || 'Pago de tarjeta',
        amountCents: toCents(num(b.amount_paid)),
        cardId: m?.[1] ?? null,
        accountId: str(b.debit_account_id),
      };
    }
    case 'transfer':
      return {
        ...base,
        description: base.description || 'Traspaso',
        amountCents: toCents(num(b.amount)),
        accountId: str(b.from_account_id),
        toAccountId: str(b.to_account_id),
      };
    case 'debit_expense':
    case 'debit_deposit':
      return { ...base, amountCents: toCents(num(b.amount)), accountId: str(b.account_id) };
    case 'recurring_confirm':
    case 'recurring_skip': {
      const m = RECURRING_ENDPOINT.exec(op.endpoint);
      const t = m ? templates?.(m[1]!) : undefined;
      const due = m?.[2] ?? null;
      const r = { ...base, templateId: m?.[1] ?? null, dueDate: due, date: str(b.date) ?? due ?? base.date };
      if (!t) return { ...r, description: base.description || 'Recurrente', amountCents: num(b.amount) ? toCents(num(b.amount)) : 0, effect: 'legacy' };
      // Préstamo: el servidor cobra la cuota de la tabla (ignora un monto distinto).
      const amount = b.amount !== undefined && t.kind !== 'loan_payment' ? num(b.amount) : Number(t.amount ?? 0);
      return {
        ...r,
        description: t.description,
        amountCents: toCents(amount),
        // Fase 8b-1: una aportación a meta es virtual (no mueve saldos proyectados).
        effect: op.type === 'recurring_skip' || t.kind === 'plan_contribution' ? 'legacy' : t.kind,
        accountId: t.account?.id ?? null,
        toAccountId: t.to_account?.id ?? null,
        cardId: t.card?.id ?? null,
        category: t.category,
      };
    }
    // Fase 10b-1: el dividendo va al efectivo de la casa de bolsa (no a débito ni a
    // crédito): sin efecto en los saldos proyectados del teléfono.
    case 'dividend_confirm':
    case 'dividend_skip':
      return { ...base, description: 'Dividendo', date: str(b.date) ?? base.date, amountCents: op.type === 'dividend_confirm' ? toCents(num(b.net)) : 0, effect: 'legacy' };
    // Fase 11-1: cobro de un trabajo o venta rápida = depósito del NETO a la cuenta.
    case 'job_payment':
    case 'job_quick_sale':
      return {
        ...base,
        effect: 'debit_deposit',
        description: base.description || (op.type === 'job_quick_sale' ? 'Venta' : 'Cobro de trabajo'),
        date: str(b.date) ?? base.date,
        amountCents: toCents(num(b.net_amount)),
        accountId: str(b.account_id),
      };
    default:
      return { ...base, amountCents: 0 };
  }
}

export const isActive = (p: ParsedPending) => p.op.status === 'pendiente' || p.op.status === 'enviando';

// Cuota de una compra a meses en centavos (HALF_UP, como el servidor).
export const installmentCents = (amountCents: number, n: number): number => Math.round(amountCents / n);

// ── Cuentas ──
// Variación del saldo total (principal + excedente) de una cuenta.
export function accountDeltaCents(pendings: ParsedPending[], accountId: string): number {
  let d = 0;
  for (const p of pendings) {
    if (!isActive(p)) continue;
    if (p.effect === 'debit_deposit' && p.accountId === accountId) d += p.amountCents;
    if (p.effect === 'debit_expense' && p.accountId === accountId) d -= p.amountCents;
    if (p.effect === 'loan_payment' && p.accountId === accountId) d -= p.amountCents; // Fase 9-1
    if (p.effect === 'card_payment' && p.accountId === accountId) d -= p.amountCents;
    if (p.effect === 'transfer') {
      if (p.accountId === accountId) d -= p.amountCents;
      if (p.toAccountId === accountId) d += p.amountCents;
    }
  }
  return d;
}

// ── Tarjetas ──
export interface CardDebt {
  deuda_ciclo_anterior: string;
  deuda_ciclo_actual: string;
  deuda_total: string;
}

// Deuda de la tarjeta con los pendientes aplicados (compras al ciclo actual; el
// pago primero al anterior y el resto al actual).
export function cardDebtWithPendings(debt: CardDebt, pendings: ParsedPending[], cardId: string): CardDebt {
  let prev = toCents(debt.deuda_ciclo_anterior);
  let cur = toCents(debt.deuda_ciclo_actual);
  const mine = pendings.filter((p) => isActive(p) && p.cardId === cardId);
  for (const p of mine) {
    if (p.effect === 'credit_purchase') cur += p.installments ? installmentCents(p.amountCents, p.installments) : p.amountCents;
  }
  for (const p of mine) {
    if (p.effect !== 'card_payment') continue;
    const toPrev = Math.min(Math.max(prev, 0), p.amountCents);
    prev -= toPrev;
    cur -= p.amountCents - toPrev;
  }
  return { deuda_ciclo_anterior: fromCents(prev), deuda_ciclo_actual: fromCents(cur), deuda_total: fromCents(prev + cur) };
}

// Cargos del ciclo actual (lo que muestra la lista de tarjetas): + compras (cuota).
export function cycleChargedWithPendings(totalCharged: string, pendings: ParsedPending[], cardId: string): string {
  let c = toCents(totalCharged);
  for (const p of pendings) {
    if (isActive(p) && p.effect === 'credit_purchase' && p.cardId === cardId) {
      c += p.installments ? installmentCents(p.amountCents, p.installments) : p.amountCents;
    }
  }
  return fromCents(c);
}

// ── Inicio ──
export interface HomeTotals {
  net_position: string;
  debit_total_balance: string;
  deuda_a_pagar: string;
  deuda_total_credito: string;
}

// `prevDebtByCard`: deuda del ciclo anterior de cada tarjeta (para repartir los
// pagos: primero a lo "a pagar este periodo"). Sin el dato, el pago reduce solo
// la deuda total.
export function homeWithPendings(h: HomeTotals, pendings: ParsedPending[], prevDebtByCard: Record<string, string>): HomeTotals {
  let debit = toCents(h.debit_total_balance);
  let aPagar = toCents(h.deuda_a_pagar);
  let total = toCents(h.deuda_total_credito);
  const remainingPrev: Record<string, number> = Object.fromEntries(
    Object.entries(prevDebtByCard).map(([k, v]) => [k, toCents(v)]),
  );
  for (const p of pendings) {
    if (!isActive(p)) continue;
    if (p.effect === 'debit_deposit') debit += p.amountCents;
    if (p.effect === 'debit_expense') debit -= p.amountCents;
    if (p.effect === 'loan_payment') debit -= p.amountCents; // Fase 9-1 (el préstamo no entra en la posición neta)
    if (p.effect === 'credit_purchase') total += p.amountCents; // con cuotas: monto completo
    if (p.effect === 'card_payment') {
      debit -= p.amountCents;
      total -= p.amountCents;
      const prev = p.cardId ? (remainingPrev[p.cardId] ?? 0) : 0;
      const toPrev = Math.min(Math.max(prev, 0), p.amountCents);
      if (p.cardId) remainingPrev[p.cardId] = prev - toPrev;
      aPagar -= toPrev;
    }
    // traspaso entre cuentas propias: no cambia el total de débito
  }
  return {
    debit_total_balance: fromCents(debit),
    deuda_a_pagar: fromCents(aPagar),
    deuda_total_credito: fromCents(total),
    net_position: fromCents(debit - total),
  };
}

// ── Avisos sin bloqueo (el saldo real puede diferir de la caché) ──
export function accountShortfallWarning(
  confirmedTotalBalance: string,
  pendings: ParsedPending[],
  accountId: string,
  outflow: number,
  excludeId?: string,
): string | null {
  const others = pendings.filter((p) => p.op.id !== excludeId);
  const after = toCents(confirmedTotalBalance) + accountDeltaCents(others, accountId) - toCents(outflow);
  return after < 0
    ? `Según los datos guardados y tus pendientes, la cuenta quedaría en ${fromCents(after)}. El saldo real puede ser distinto: si no alcanza, el servidor lo rechazará y quedará "Por revisar".`
    : null;
}

export function paymentExceedsDebtWarning(
  debt: CardDebt,
  pendings: ParsedPending[],
  cardId: string,
  amount: number,
  excludeId?: string,
): string | null {
  const others = pendings.filter((p) => p.op.id !== excludeId);
  const projected = toCents(cardDebtWithPendings(debt, others, cardId).deuda_total);
  return toCents(amount) > projected
    ? `Según los datos guardados y tus pendientes, la deuda total es ${fromCents(projected)} y el pago la supera. Si al enviarlo también la supera, el servidor lo rechazará y quedará "Por revisar".`
    : null;
}

// ── Cierre de sesión (decisión d) ──
export function logoutBlockMessage(c: PendingCounts): string | null {
  if (c.pendiente === 0 && c.por_revisar === 0) return null;
  const parts = [
    c.pendiente > 0 ? `${c.pendiente} ${c.pendiente === 1 ? 'registro pendiente' : 'registros pendientes'} de enviar` : null,
    c.por_revisar > 0 ? `${c.por_revisar} por revisar` : null,
  ].filter(Boolean);
  return `Tienes ${parts.join(' y ')}. Si cierras sesión se perderían: sincronízalos o descártalos antes.`;
}

// Mezcla una lista confirmada (fecha descendente, como la sirve el servidor) con
// pendientes, por fecha; en la misma fecha, el pendiente primero (es más nuevo).
export type Merged<T> = { kind: 'confirmed'; item: T } | { kind: 'pending'; p: ParsedPending };
export function mergeByDateDesc<T>(confirmed: T[], dateOf: (t: T) => string, pendings: ParsedPending[]): Merged<T>[] {
  const ps = [...pendings].sort((a, b) => b.date.localeCompare(a.date) || b.op.created_at.localeCompare(a.op.created_at));
  const out: Merged<T>[] = [];
  let i = 0;
  for (const item of confirmed) {
    while (i < ps.length && ps[i]!.date >= dateOf(item)) out.push({ kind: 'pending', p: ps[i++]! });
    out.push({ kind: 'confirmed', item });
  }
  while (i < ps.length) out.push({ kind: 'pending', p: ps[i++]! });
  return out;
}
