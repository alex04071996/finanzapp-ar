import { Injectable } from '@nestjs/common';
import { DebitTxType, IncomeCategory, Prisma, TransactionCategory } from '@prisma/client';
import type {
  CategorizeMovementsResponse,
  CategorizeSkipReason,
  MovementCategory,
  MovementSource,
  UpdateMovementCategoryResponse,
  LinkMovementJobResponse,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { isExpenseCategory, isIncomeCategory } from '../common/category-labels';
import {
  debitCategoryData,
  MSG_DERIVED,
  MSG_INCOME_ON_EXPENSE,
  MSG_NOT_CATEGORIZABLE,
} from '../common/debit-category';
import { notFound, validationError } from '../common/rejection';
import { debitCategoryOf } from '../debit/debit.serializers';
import { CategorizeMovementsDto } from './dto/categorize.dto';
import { MovementsService } from './movements.service';

const MSG_NOT_JOB_COST = 'Solo un gasto o una compra con tarjeta se liga a un trabajo o venta como costo';
import { isCategorizableKind } from './movements.mapper';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-1 — categoría de un movimiento, individual o masiva.
// Regla: cambiar SOLO la categoría está permitido aunque el movimiento esté
// bloqueado (periodo o ciclo cerrado, cuenta o tarjeta archivada): no mueve
// saldos ni toca otro campo. Con operation_id aplica a todas sus partes.
// Se categorizan gastos (compra con tarjeta o gasto de débito: categoría de
// gasto) y depósitos (categoría de ingreso). Traspasos, pagos de tarjeta,
// rendimientos y ajustes con el banco, no.
// ─────────────────────────────────────────────────────────────────────────

type Group = 'expense' | 'income';

// Un movimiento resuelto: tabla, unidad a actualizar y su grupo.
interface Target {
  source: MovementSource;
  id: string; // id pedido (o el principal del feed)
  key: string; // unidad: operation_id o id
  group: Group | null; // null → no se categoriza
  operationId: string | null;
}

function groupOf(category: string): Group {
  if (category === 'RENDIMIENTOS') throw validationError(MSG_DERIVED);
  if (isExpenseCategory(category)) return 'expense';
  if (isIncomeCategory(category)) return 'income';
  throw validationError(`Categoría desconocida: ${category}`);
}

@Injectable()
export class MovementCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly movements: MovementsService,
  ) {}

  // PATCH /api/movements/:source/:id/category
  async updateOne(
    userId: string,
    source: MovementSource,
    id: string,
    category: string | null,
  ): Promise<UpdateMovementCategoryResponse> {
    if (source === 'credit') {
      const t = await this.prisma.creditTransaction.findFirst({ where: { id, userId }, select: { id: true } });
      if (!t) {
        const adj = await this.prisma.creditAdjustment.findFirst({ where: { id, userId }, select: { id: true } });
        if (adj) throw validationError(MSG_NOT_CATEGORIZABLE);
        throw notFound('Movimiento no encontrado');
      }
      if (category !== null && groupOf(category) !== 'expense') throw validationError(MSG_INCOME_ON_EXPENSE);
      await this.prisma.creditTransaction.update({
        where: { id },
        data: { category: category as TransactionCategory | null },
      });
      return { source, id, category: category as MovementCategory | null, rows_updated: 1 };
    }

    const t = await this.prisma.debitTransaction.findFirst({
      where: { id, userId },
      select: { id: true, type: true, operationId: true },
    });
    if (!t) throw notFound('Movimiento no encontrado');
    if (t.type !== DebitTxType.expense && t.type !== DebitTxType.deposit) throw validationError(MSG_NOT_CATEGORIZABLE);
    const data = debitCategoryData(t.type, category); // 400 si no corresponde al tipo
    const r = await this.prisma.debitTransaction.updateMany({
      where: t.operationId ? { userId, operationId: t.operationId } : { userId, id },
      data,
    });
    return {
      source,
      id,
      category: debitCategoryOf({ type: t.type, ...data }),
      rows_updated: r.count,
    };
  }

  // PATCH /api/movements/:source/:id/job (Fase 11-2) — liga/desliga un gasto o una
  // compra a un trabajo o venta como costo. No toca montos ni saldos: se permite aunque
  // el movimiento esté bloqueado (periodo o ciclo cerrado, cuenta o tarjeta archivada).
  async linkJob(userId: string, source: MovementSource, id: string, jobId: string | null): Promise<LinkMovementJobResponse> {
    const job = jobId === null ? null : await this.prisma.job.findFirst({ where: { id: jobId, userId }, select: { id: true, description: true, kind: true } });
    if (jobId !== null && !job) throw notFound('Trabajo no encontrado');
    if (source === 'credit') {
      const t = await this.prisma.creditTransaction.findFirst({ where: { id, userId }, select: { id: true } });
      if (!t) {
        const adj = await this.prisma.creditAdjustment.findFirst({ where: { id, userId }, select: { id: true } });
        if (adj) throw validationError(MSG_NOT_JOB_COST);
        throw notFound('Movimiento no encontrado');
      }
      await this.prisma.creditTransaction.update({ where: { id }, data: { jobId } });
      return { source, id, job, rows_updated: 1 };
    }
    const t = await this.prisma.debitTransaction.findFirst({ where: { id, userId }, select: { id: true, type: true, operationId: true } });
    if (!t) throw notFound('Movimiento no encontrado');
    if (t.type !== DebitTxType.expense) throw validationError(MSG_NOT_JOB_COST);
    const r = await this.prisma.debitTransaction.updateMany({
      where: t.operationId ? { userId, operationId: t.operationId, type: DebitTxType.expense } : { userId, id },
      data: { jobId },
    });
    return { source, id, job, rows_updated: r.count };
  }

  // POST /api/movements/categorize
  async categorize(userId: string, dto: CategorizeMovementsDto): Promise<CategorizeMovementsResponse> {
    const group = groupOf(dto.category);
    if (!!dto.items === !!dto.filter) throw validationError('Envía la lista de movimientos (items) o el filtro (filter), solo uno');
    const dryRun = dto.dry_run === true;

    const skipped: CategorizeMovementsResponse['skipped'] = [];
    const targets = dto.items ? await this.resolveItems(userId, dto.items, skipped) : await this.resolveFilter(userId, dto);

    const apply: Target[] = [];
    for (const t of targets) {
      if (t.group === null) skipped.push({ source: t.source, id: t.id, reason: 'not_categorizable' });
      else if (t.group !== group) skipped.push({ source: t.source, id: t.id, reason: 'wrong_kind' });
      else apply.push(t);
    }

    if (!dryRun && apply.length) {
      const creditIds = apply.filter((t) => t.source === 'credit').map((t) => t.id);
      const debitIds = apply.filter((t) => t.source === 'debit' && !t.operationId).map((t) => t.id);
      const debitOps = apply.filter((t) => t.source === 'debit' && t.operationId).map((t) => t.operationId!);
      const debitData =
        group === 'expense'
          ? { category: dto.category as TransactionCategory, incomeCategory: null }
          : { category: null, incomeCategory: dto.category as IncomeCategory };
      const debitType = group === 'expense' ? DebitTxType.expense : DebitTxType.deposit;
      // Una sola transacción: todo o nada.
      await this.prisma.$transaction(async (tx) => {
        if (creditIds.length) {
          await tx.creditTransaction.updateMany({
            where: { userId, id: { in: creditIds } },
            data: { category: dto.category as TransactionCategory },
          });
        }
        const or: Prisma.DebitTransactionWhereInput[] = [];
        if (debitIds.length) or.push({ id: { in: debitIds } });
        if (debitOps.length) or.push({ operationId: { in: debitOps } });
        if (or.length) {
          await tx.debitTransaction.updateMany({ where: { userId, type: debitType, OR: or }, data: debitData });
        }
      });
    }

    const byReason: Record<CategorizeSkipReason, number> = { not_categorizable: 0, wrong_kind: 0, not_found: 0 };
    for (const s of skipped) byReason[s.reason] += 1;
    return {
      dry_run: dryRun,
      matched: targets.length + byReason.not_found,
      updated: apply.length,
      skipped,
      skipped_by_reason: byReason,
    };
  }

  // Lista explícita → unidades (sin duplicar partes de una misma operación).
  private async resolveItems(
    userId: string,
    items: { source: MovementSource; id: string }[],
    skipped: CategorizeMovementsResponse['skipped'],
  ): Promise<Target[]> {
    const creditIds = [...new Set(items.filter((i) => i.source === 'credit').map((i) => i.id))];
    const debitIds = [...new Set(items.filter((i) => i.source === 'debit').map((i) => i.id))];
    const [credit, adjustments, debit] = await Promise.all([
      creditIds.length
        ? this.prisma.creditTransaction.findMany({ where: { userId, id: { in: creditIds } }, select: { id: true } })
        : [],
      creditIds.length
        ? this.prisma.creditAdjustment.findMany({ where: { userId, id: { in: creditIds } }, select: { id: true } })
        : [],
      debitIds.length
        ? this.prisma.debitTransaction.findMany({
            where: { userId, id: { in: debitIds } },
            select: { id: true, type: true, operationId: true },
          })
        : [],
    ]);
    const creditSet = new Set(credit.map((c) => c.id));
    const adjSet = new Set(adjustments.map((a) => a.id));
    const debitById = new Map(debit.map((d) => [d.id, d]));

    const out: Target[] = [];
    const seen = new Set<string>();
    for (const id of creditIds) {
      if (creditSet.has(id)) out.push({ source: 'credit', id, key: `c:${id}`, group: 'expense', operationId: null });
      else if (adjSet.has(id)) out.push({ source: 'credit', id, key: `c:${id}`, group: null, operationId: null });
      else skipped.push({ source: 'credit', id, reason: 'not_found' });
    }
    for (const id of debitIds) {
      const d = debitById.get(id);
      if (!d) {
        skipped.push({ source: 'debit', id, reason: 'not_found' });
        continue;
      }
      const key = d.operationId ? `op:${d.operationId}` : `d:${id}`;
      if (seen.has(key)) continue; // otra parte de la misma operación
      seen.add(key);
      const group: Group | null =
        d.type === DebitTxType.expense ? 'expense' : d.type === DebitTxType.deposit ? 'income' : null;
      out.push({ source: 'debit', id, key, group, operationId: d.operationId });
    }
    return out;
  }

  // "Todo lo filtrado": las filas del feed con ese filtro (mismo SQL y tope que el
  // Excel: CategorizeMaxFiltered = MovementsExportMaxRows = 10 000 → 422).
  private async resolveFilter(
    userId: string,
    dto: CategorizeMovementsDto,
  ): Promise<Target[]> {
    const rows = await this.movements.exportRows(userId, dto.filter!, `que se puede clasificar de una vez`);
    return rows.map((r) => ({
      source: r.source,
      id: r.id,
      key: r.operation_id ? `op:${r.operation_id}` : `${r.source}:${r.id}`,
      group: !isCategorizableKind(r.kind) ? null : r.kind === 'expense' ? 'expense' : 'income',
      operationId: r.source === 'debit' ? r.operation_id : null,
    }));
  }
}
