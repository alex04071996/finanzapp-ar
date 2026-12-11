import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  MovementDto,
  MovementFlow,
  MovementKind,
  MovementSort,
  MovementSource,
  MovementCategory,
} from '@finanzapp/contracts';
import { dateStr, isoStr, money } from '../common/serialize';

// Fila del UNION de crédito + débito (ver movements.service.ts).
export interface LegRow {
  account_id: string;
  account_name: string;
  flow: MovementFlow;
  amount: string;
}

export interface MovementRow {
  source: MovementSource;
  id: string;
  operation_id: string | null;
  date: Date;
  created_at: Date;
  description: string;
  kind: MovementKind;
  flow: MovementFlow;
  amount: Prisma.Decimal;
  account_id: string;
  account_name: string;
  account_archived: boolean;
  cp_id: string | null;
  cp_name: string | null;
  category: string | null;
  is_installment: boolean | null;
  total_installments: number | null;
  installments_remaining: number | null;
  installment_amount: Prisma.Decimal | null;
  cycle_id: string | null;
  legs: LegRow[] | null;
  // Fase 3c-1 (ver feed-sql.ts)
  cashback_percentage: Prisma.Decimal | null;
  cashback_amount: Prisma.Decimal | null;
  editable: boolean;
  lock_reason: string | null;
  pay_card_id: string | null; // Fase 3c-2: tarjeta pagada (card_payment ligado)
  pay_card_name: string | null;
  // Fase 8a-1
  rec_occ_id?: string | null;
  rec_template_id?: string | null;
  rec_due_date?: Date | null;
  rec_description?: string | null;
  prop_id?: string | null; // Fase 10a-2
  prop_name?: string | null;
  brk_id?: string | null; // Fase 10b
  brk_name?: string | null;
  job_id?: string | null; // Fase 11-1
  job_name?: string | null;
  rev_role?: 'reversal' | 'reversed' | null; // Fase 12-1
  rev_operation_id?: string | null;
  rev_date?: Date | null;
  rev_eligible?: boolean | null;
  reversal_block?: string | null;
}

// Signo desde el punto de vista del usuario: gasto/cargo resta, ingreso e
// interés suman. Traspasos y pagos de tarjeta NO son gasto ni ingreso → null.
// Fase 3c-4: ajuste con el banco → cargo (flow out) resta, abono suma.
export function signedAmountOf(kind: MovementKind, amount: Prisma.Decimal, flow?: MovementFlow): string | null {
  if (kind === 'expense') return money(amount.neg());
  if (kind === 'adjustment') return money(flow === 'out' ? amount.neg() : amount);
  if (kind === 'income' || kind === 'interest') return money(amount);
  if (kind === 'refund') return money(amount.neg()); // Fase 12-1: la devolución resta del ingreso
  return null;
}

// Fase 7a-1: se le asigna categoría a gastos (crédito o débito) y depósitos.
// Traspasos, pagos de tarjeta, rendimientos y ajustes con el banco, no.
export function isCategorizableKind(kind: MovementKind): boolean {
  return kind === 'expense' || kind === 'income';
}

export function toMovementDto(r: MovementRow): MovementDto {
  return {
    id: r.id,
    operation_id: r.operation_id,
    source: r.source,
    kind: r.kind,
    flow: r.flow,
    date: dateStr(r.date),
    created_at: isoStr(r.created_at),
    description: r.description,
    account: {
      id: r.account_id,
      name: r.account_name,
      type: r.source === 'credit' ? 'credit_card' : 'debit_account',
      archived: r.account_archived,
    },
    counterpart: r.cp_id ? { id: r.cp_id, name: r.cp_name } : null,
    amount: money(r.amount),
    signed_amount: signedAmountOf(r.kind, r.amount, r.flow),
    category: (r.category as MovementCategory | null) ?? null,
    categorizable: isCategorizableKind(r.kind),
    installment:
      r.is_installment && r.total_installments !== null && r.installment_amount !== null
        ? {
            total: r.total_installments,
            remaining: r.installments_remaining ?? 0,
            amount: money(r.installment_amount),
          }
        : null,
    cycle_id: r.cycle_id,
    legs: (r.legs ?? []).map((l) => ({
      account: { id: l.account_id, name: l.account_name },
      flow: l.flow,
      amount: new Prisma.Decimal(l.amount).toFixed(2),
    })),
    cashback:
      r.cashback_percentage !== null && r.cashback_amount !== null
        ? { percentage: money(r.cashback_percentage), amount: money(r.cashback_amount) }
        : null,
    editable: r.editable,
    lock_reason: r.editable ? null : r.lock_reason,
    paid_card: r.pay_card_id ? { id: r.pay_card_id, name: r.pay_card_name ?? '' } : null,
    recurring:
      r.rec_occ_id && r.rec_template_id && r.rec_due_date
        ? {
            template_id: r.rec_template_id,
            occurrence_id: r.rec_occ_id,
            description: r.rec_description ?? '',
            due_date: dateStr(r.rec_due_date),
          }
        : null,
    property: r.prop_id ? { id: r.prop_id, name: r.prop_name ?? '' } : null, // Fase 10a-2
    broker: r.brk_id ? { id: r.brk_id, name: r.brk_name ?? '' } : null, // Fase 10b
    job: r.job_id ? { id: r.job_id, name: r.job_name ?? '' } : null, // Fase 11-1
    // Fase 12-1: anulada / anulación, y si se puede anular (con el motivo si no).
    reversal:
      r.rev_role && r.rev_operation_id && r.rev_date
        ? { role: r.rev_role, operation_id: r.rev_operation_id, date: dateStr(r.rev_date) }
        : null,
    reversible: Boolean(r.rev_eligible) && !r.rev_role && !r.reversal_block,
    reversal_block: r.rev_eligible && !r.rev_role ? (r.reversal_block ?? null) : null,
  };
}

// ── Cursor opaco (keyset): posición del último elemento en el orden pedido ──
export interface CursorPosition {
  amount?: string;
  date: string; // YYYY-MM-DD
  createdAt: string; // ISO
  id: string;
}

export function encodeCursor(sort: MovementSort, r: MovementRow): string {
  const pos: CursorPosition = {
    date: dateStr(r.date),
    createdAt: isoStr(r.created_at),
    id: r.id,
    ...(sort.startsWith('amount') ? { amount: r.amount.toFixed(2) } : {}),
  };
  return Buffer.from(JSON.stringify({ s: sort, p: pos }), 'utf8').toString('base64url');
}

export function decodeCursor(sort: MovementSort, cursor: string): CursorPosition {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      s: MovementSort;
      p: CursorPosition;
    };
    const p = parsed.p;
    const valid =
      parsed.s === sort &&
      /^\d{4}-\d{2}-\d{2}$/.test(p.date) &&
      !Number.isNaN(Date.parse(p.createdAt)) &&
      typeof p.id === 'string' &&
      p.id.length > 0 &&
      (!sort.startsWith('amount') || (typeof p.amount === 'string' && /^\d+(\.\d+)?$/.test(p.amount)));
    if (!valid) throw new Error('cursor');
    return p;
  } catch {
    throw new BadRequestException('Cursor inválido (debe venir de la página anterior con el mismo orden)');
  }
}
