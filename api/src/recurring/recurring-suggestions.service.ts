import { Injectable, Logger } from '@nestjs/common';
import { DebitTxType, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type {
  CreateRecurringTemplateRequest,
  DismissRecurringSuggestionResponse,
  IncomeCategory,
  RecurringSuggestion,
  RecurringSuggestionOccurrence,
  RecurringSuggestionsResponse,
  RecurringSuggestionTemplateResponse,
  ScanRecurringSuggestionsResponse,
  SuggestionFrequency,
  TransactionCategory,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr, isoStr } from '../common/serialize';
import { notFound } from '../common/rejection';
import {
  detectRecurring,
  monthsBefore,
  normalizeDescription,
  templateKey,
  WINDOW_MONTHS,
  type DetectedSuggestion,
  type DetectionRow,
} from './detection';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-3 — recurrentes detectados. Carga los candidatos de los últimos 6 meses (con TODAS
// las exclusiones), corre el motor puro (detection.ts) y guarda las sugerencias:
//   - pendiente que sigue saliendo → se actualiza (monto, próxima fecha, apariciones);
//   - pendiente que ya no sale → se borra; descartada → nunca se toca ni vuelve a salir;
//   - nueva → se crea y, si hubo alguna, UNA alerta agrupada «Hay N recurrentes sugeridas».
// Nada crea plantillas: aceptar devuelve el prellenado del formulario.
// ─────────────────────────────────────────────────────────────────────────

/** Débito: solo gasto y depósito (fuera traspasos, pagos de tarjeta y préstamo, rendimientos, inversiones…). */
const DEBIT_TYPES: DebitTxType[] = [DebitTxType.expense, DebitTxType.deposit];
const TEMPLATE_KINDS = ['debit_expense', 'debit_deposit', 'credit_purchase'] as const;

@Injectable()
export class RecurringSuggestionsService {
  private readonly logger = new Logger(RecurringSuggestionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ════════════════ Candidatos ════════════════

  /** Movimientos candidatos del usuario en la ventana (sin nada ligado ni de cuentas/tarjetas archivadas). */
  async candidates(userId: string, today: string): Promise<DetectionRow[]> {
    const from = parseCivilDateOnly(monthsBefore(today, WINDOW_MONTHS));
    const to = parseCivilDateOnly(today);
    const debit = await this.prisma.debitTransaction.findMany({
      where: {
        userId,
        type: { in: DEBIT_TYPES },
        transactionDate: { gte: from, lte: to },
        // Excluye lo ligado: recurrente, trabajo (costo o cobro), devolución, inmueble, renta,
        // casa de bolsa, inversión, pago de tarjeta y anulación.
        recurringOccurrenceId: null,
        jobId: null,
        jobPaymentId: null,
        jobRefundId: null,
        propertyId: null,
        rentalContractId: null,
        brokerId: null,
        termInvestmentId: null,
        creditCardId: null,
        reversalOf: null,
        reversals: { none: {} },
        account: { archivedAt: null },
      },
      select: {
        id: true, type: true, amount: true, description: true, transactionDate: true, operationId: true, category: true, incomeCategory: true,
        account: { select: { id: true, parentId: true, isSubAccount: true, parent: { select: { archivedAt: true } } } },
      },
    });
    // Una operación PF1 (sub-apartado + principal) es UN movimiento de la cuenta principal.
    const byOp = new Map<string, DetectionRow>();
    const rows: DetectionRow[] = [];
    for (const t of debit) {
      if (t.account.isSubAccount && t.account.parent?.archivedAt) continue;
      const ownerId = t.account.isSubAccount && t.account.parentId ? t.account.parentId : t.account.id;
      const amountCents = Math.round(Number(t.amount.mul(100)));
      const key = t.operationId ?? t.id;
      const prev = byOp.get(key);
      if (prev) {
        prev.amountCents += amountCents;
        continue;
      }
      const r: DetectionRow = {
        source: 'debit',
        id: t.id,
        ownerId,
        direction: t.type === DebitTxType.deposit ? 'income' : 'expense',
        date: dateStr(t.transactionDate),
        amountCents,
        description: t.description,
        category: t.type === DebitTxType.deposit ? t.incomeCategory : t.category,
      };
      byOp.set(key, r);
      rows.push(r);
    }
    const credit = await this.prisma.creditTransaction.findMany({
      where: {
        userId,
        transactionDate: { gte: from, lte: to },
        isInstallment: false, // a meses: una sola compra, no se repite
        recurringOccurrenceId: null,
        jobId: null,
        propertyId: null,
        card: { archivedAt: null },
      },
      select: { id: true, cardId: true, amount: true, description: true, transactionDate: true, category: true },
    });
    for (const t of credit) {
      rows.push({
        source: 'credit',
        id: t.id,
        ownerId: t.cardId,
        direction: 'expense',
        date: dateStr(t.transactionDate),
        amountCents: Math.round(Number(t.amount.mul(100))),
        description: t.description,
        category: t.category,
      });
    }
    return rows;
  }

  /** Claves de las plantillas no archivadas de gasto, depósito y compra (descripción normalizada + cuenta o tarjeta). */
  async templateKeys(userId: string): Promise<Set<string>> {
    const ts = await this.prisma.recurringTemplate.findMany({
      where: { userId, archivedAt: null, kind: { in: [...TEMPLATE_KINDS] } },
      select: { kind: true, accountId: true, cardId: true, description: true },
    });
    const keys = new Set<string>();
    for (const t of ts) {
      const norm = normalizeDescription(t.description);
      if (t.kind === 'credit_purchase' && t.cardId) keys.add(templateKey('credit', t.cardId, norm));
      else if (t.accountId) keys.add(templateKey('debit', t.accountId, norm));
    }
    return keys;
  }

  /** Solo lectura: lo que detectaría hoy (sin guardar). Lo usa `scan` y el reporte sobre la BD de dev. */
  async detect(userId: string, now: Date = new Date()): Promise<DetectedSuggestion[]> {
    const today = dateStr(civilToday(now));
    const [rows, templates] = await Promise.all([this.candidates(userId, today), this.templateKeys(userId)]);
    return detectRecurring(rows, templates, today);
  }

  // ════════════════ Búsqueda ════════════════

  async scan(userId: string, now: Date = new Date()): Promise<ScanRecurringSuggestionsResponse> {
    const found = await this.detect(userId, now);
    const newOnes = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.recurringSuggestion.findMany({ where: { userId }, select: { id: true, fingerprint: true, status: true } });
      const byFp = new Map(existing.map((e) => [e.fingerprint, e]));
      const seen = new Set<string>();
      const created: string[] = [];
      for (const s of found) {
        seen.add(s.fingerprint);
        const prev = byFp.get(s.fingerprint);
        if (prev?.status === 'dismissed') continue; // descartada: no vuelve nunca
        const data = {
          direction: s.direction,
          source: s.source,
          accountId: s.source === 'debit' ? s.ownerId : null,
          cardId: s.source === 'credit' ? s.ownerId : null,
          descriptionNorm: s.descriptionNorm.slice(0, 255),
          description: s.description.slice(0, 255),
          frequency: s.frequency,
          amount: new Prisma.Decimal(s.amountCents).div(100),
          nextDate: parseCivilDateOnly(s.nextDate),
          category: s.category,
          occurrences: s.occurrences as unknown as Prisma.InputJsonValue,
          lastSeenAt: now,
        };
        if (prev) await tx.recurringSuggestion.update({ where: { id: prev.id }, data });
        else {
          await tx.recurringSuggestion.create({ data: { ...data, userId, fingerprint: s.fingerprint.slice(0, 400), firstSeenAt: now } });
          created.push(s.fingerprint);
        }
      }
      // Pendientes que ya no salen (dejó de repetirse, ya hay plantilla…): se borran.
      const stale = existing.filter((e) => e.status === 'pending' && !seen.has(e.fingerprint)).map((e) => e.id);
      if (stale.length) await tx.recurringSuggestion.deleteMany({ where: { id: { in: stale } } });
      await tx.user.update({ where: { id: userId }, data: { suggestionsScannedAt: now } });
      return created;
    });
    const list = await this.list(userId);
    if (newOnes.length > 0) await this.alert(userId, list.suggestions.length, newOnes, now);
    return { ...list, new_count: newOnes.length };
  }

  /** Job diario (03:45): todos los usuarios. */
  async scanAll(now: Date = new Date()): Promise<{ users: number; new_suggestions: number }> {
    const users = await this.prisma.user.findMany({ select: { id: true } });
    let total = 0;
    for (const u of users) {
      try {
        total += (await this.scan(u.id, now)).new_count;
      } catch (e) {
        this.logger.error(`[Sugerencias] falló la búsqueda de un usuario`, e as Error);
      }
    }
    return { users: users.length, new_suggestions: total };
  }

  // Una sola alerta agrupada: la anterior sin leer pasa al historial (marcada leída).
  private async alert(userId: string, pending: number, newFingerprints: string[], now: Date): Promise<void> {
    if (pending === 0) return;
    await this.prisma.scheduledNotification.updateMany({
      where: { userId, type: 'recurring_suggestions', readAt: null },
      data: { readAt: now },
    });
    const ref = createHash('sha256').update([...newFingerprints].sort().join('\n')).digest('hex').slice(0, 32);
    await this.notifications.send({
      userId,
      type: 'recurring_suggestions',
      title: pending === 1 ? 'Hay 1 recurrente sugerida' : `Hay ${pending} recurrentes sugeridas`,
      message: 'Revísalas en la web: Recurrentes → Sugerencias. Nada se crea sin que lo confirmes.',
      referenceId: ref,
      referenceType: 'recurring_suggestions',
    });
  }

  // ════════════════ Lectura y acciones ════════════════

  async list(userId: string): Promise<RecurringSuggestionsResponse> {
    const [rows, templates, user] = await Promise.all([
      this.prisma.recurringSuggestion.findMany({
        where: { userId, status: 'pending' },
        include: { account: { select: { id: true, name: true, archivedAt: true } }, card: { select: { id: true, name: true, archivedAt: true } } },
        orderBy: [{ nextDate: 'asc' }, { firstSeenAt: 'asc' }],
      }),
      this.templateKeys(userId),
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { suggestionsScannedAt: true } }),
    ]);
    const suggestions = rows
      // Lo que ya coincide con una plantilla (creada desde la sugerencia o a mano) no sale.
      .filter((r) => !templates.has(templateKey(r.source as 'debit' | 'credit', (r.accountId ?? r.cardId)!, r.descriptionNorm)))
      .filter((r) => !(r.account?.archivedAt || r.card?.archivedAt))
      .map((r): RecurringSuggestion => ({
        id: r.id,
        direction: r.direction as RecurringSuggestion['direction'],
        source: r.source as RecurringSuggestion['source'],
        account: r.account ? { id: r.account.id, name: r.account.name, archived: false } : null,
        card: r.card ? { id: r.card.id, name: r.card.name, archived: false } : null,
        description: r.description,
        frequency: r.frequency as SuggestionFrequency,
        amount: r.amount.toFixed(2),
        next_date: dateStr(r.nextDate),
        category: r.category as TransactionCategory | IncomeCategory | null,
        occurrences: r.occurrences as unknown as RecurringSuggestionOccurrence[],
        first_seen_at: isoStr(r.firstSeenAt),
      }));
    return { suggestions, last_scan_at: isoStr(user.suggestionsScannedAt) };
  }

  private async owned(userId: string, id: string) {
    const s = await this.prisma.recurringSuggestion.findFirst({ where: { id, userId } });
    if (!s) throw notFound('Sugerencia no encontrada');
    return s;
  }

  async dismiss(userId: string, id: string, now: Date = new Date()): Promise<DismissRecurringSuggestionResponse> {
    const s = await this.owned(userId, id);
    if (s.status !== 'dismissed') await this.prisma.recurringSuggestion.update({ where: { id }, data: { status: 'dismissed', dismissedAt: now } });
    return { id, dismissed: true };
  }

  /** Aceptar: SOLO devuelve el prellenado del formulario de plantilla; no crea nada. */
  async template(userId: string, id: string): Promise<RecurringSuggestionTemplateResponse> {
    const s = await this.owned(userId, id);
    const base = {
      description: s.description,
      amount: Number(s.amount),
      category: s.category as TransactionCategory | IncomeCategory | null,
      frequency: s.frequency as SuggestionFrequency,
      start_date: dateStr(s.nextDate),
      end_type: 'none' as const,
      mode: 'confirm' as const,
    };
    const template: CreateRecurringTemplateRequest =
      s.source === 'credit'
        ? { ...base, kind: 'credit_purchase', card_id: s.cardId! }
        : { ...base, kind: s.direction === 'income' ? 'debit_deposit' : 'debit_expense', account_id: s.accountId! };
    return { template };
  }
}
