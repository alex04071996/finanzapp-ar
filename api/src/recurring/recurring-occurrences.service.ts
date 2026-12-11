import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma, RecurringStatus, type RecurringOccurrence as OccRow } from '@prisma/client';
import type {
  ConfirmOccurrenceResponse,
  PendingOccurrence,
  ScheduledEvent,
  SkipOccurrenceResponse,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import type { IdempotencyScope } from '../common/idempotency/idempotency.service';
import { addDays, civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { alreadyConfirmed, codeOf, notFound, templatePaused, validationError } from '../common/rejection';
import { registerLoanPayment } from '../loans/loan-ledger';
import { datesBetween, isRuleDate, nextDates } from './recurrence';
import {
  OCCURRENCE_INCLUDE,
  ruleOf,
  serializeOccurrence,
  serializeTemplate,
  TEMPLATE_INCLUDE,
  type OccurrenceWithLinks,
  type TemplateWithRefs,
} from './recurring.serializers';

type Tx = Prisma.TransactionClient;

// Máximo de días que el generador recupera hacia atrás (servidor apagado mucho tiempo).
export const MAX_CATCH_UP_DAYS = 400;
// Confirmar por adelantado: hasta N días en el futuro.
export const MAX_CONFIRM_AHEAD_DAYS = 60;

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — ocurrencias de las plantillas recurrentes.
//  - Generador (job 00:10, al arrancar y al crear/editar/reanudar): crea las
//    ocurrencias de [generated_through + 1, hoy] (recupera días faltantes;
//    idempotente por el único (plantilla, fecha)). En modo automático registra
//    cada una con los servicios reales; si falla queda por_confirmar con el
//    motivo y una alerta.
//  - Confirmar / omitir por (plantilla, fecha): crea la ocurrencia si aún no se
//    generó (confirmación sin conexión desde el aviso). El movimiento y el cambio
//    de estado van en la MISMA transacción, con la ocurrencia bloqueada (FOR
//    UPDATE): una segunda confirmación → 409 ALREADY_CONFIRMED, sin duplicar.
// ─────────────────────────────────────────────────────────────────────────
@Injectable()
export class RecurringOccurrencesService {
  private readonly logger = new Logger(RecurringOccurrencesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly debitTx: DebitTransactionsService,
    private readonly creditTx: CreditTransactionsService,
    private readonly accounts: AccountsService,
  ) {}

  // ── Generación ──

  // Todas las plantillas activas (job diario). Una que falla no detiene al resto.
  async generateAll(now = new Date()): Promise<{ templates: number; created: number; auto: number; failed: number }> {
    const today = civilToday(now);
    const templates = await this.prisma.recurringTemplate.findMany({
      where: { status: RecurringStatus.active, archivedAt: null },
      include: TEMPLATE_INCLUDE,
    });
    const total = { templates: templates.length, created: 0, auto: 0, failed: 0 };
    for (const t of templates) {
      try {
        const r = await this.generateTemplate(t, today);
        total.created += r.created;
        total.auto += r.auto;
        total.failed += r.failed;
      } catch (e) {
        this.logger.error(`[Recurrentes] plantilla ${t.id} falló al generar`, e as Error);
      }
    }
    return total;
  }

  async generateForUser(userId: string, today: Date) {
    const templates = await this.prisma.recurringTemplate.findMany({
      where: { userId, status: RecurringStatus.active, archivedAt: null },
      include: TEMPLATE_INCLUDE,
    });
    const total = { created: 0, auto: 0, failed: 0 };
    for (const t of templates) {
      const r = await this.generateTemplate(t, today);
      total.created += r.created;
      total.auto += r.auto;
      total.failed += r.failed;
    }
    return total;
  }

  // Ocurrencias de UNA plantilla hasta `today` (inclusive).
  async generateTemplate(t: TemplateWithRefs, today: Date): Promise<{ created: number; auto: number; failed: number }> {
    const out = { created: 0, auto: 0, failed: 0 };
    if (t.status !== RecurringStatus.active || t.archivedAt) return out;
    // Cuenta/tarjeta archivada sin aviso previo (red de seguridad del evento) → pausar.
    const archivedRef = [t.account, t.toAccount, t.card].find((r) => r?.archivedAt);
    if (archivedRef) {
      await this.pauseForArchived(t, archivedRef.name);
      return out;
    }
    let from = t.generatedThrough ? addDays(t.generatedThrough, 1) : t.startDate;
    if (from.getTime() < t.startDate.getTime()) from = t.startDate;
    const floor = addDays(today, -MAX_CATCH_UP_DAYS);
    if (from.getTime() < floor.getTime()) from = floor;
    if (from.getTime() <= today.getTime()) {
      const dates = datesBetween(ruleOf(t), from, today);
      if (dates.length) {
        const r = await this.prisma.recurringOccurrence.createMany({
          data: dates.map((dueDate) => ({ userId: t.userId, templateId: t.id, dueDate })),
          skipDuplicates: true,
        });
        out.created = r.count;
      }
    }
    // Solo avanza si la plantilla sigue activa (una pausa concurrente no se pisa).
    await this.prisma.recurringTemplate.updateMany({
      where: { id: t.id, status: RecurringStatus.active, OR: [{ generatedThrough: null }, { generatedThrough: { lt: today } }] },
      data: { generatedThrough: today },
    });
    if (t.mode === 'auto' && t.amount) {
      // Pendientes nunca intentadas (sin motivo de fallo): las que se acaban de crear
      // y las que una corrida anterior dejó sin intentar.
      const pending = await this.prisma.recurringOccurrence.findMany({
        where: { templateId: t.id, status: 'por_confirmar', failureCode: null, dueDate: { lte: today } },
        orderBy: { dueDate: 'asc' },
      });
      for (const occ of pending) {
        const ok = await this.registerAuto(t, occ);
        if (ok) out.auto++;
        else out.failed++;
      }
    }
    return out;
  }

  private async pauseForArchived(t: TemplateWithRefs, name: string) {
    const reason = `"${name}" se archivó`;
    const r = await this.prisma.recurringTemplate.updateMany({
      where: { id: t.id, status: RecurringStatus.active },
      data: { status: RecurringStatus.paused, pausedReason: reason },
    });
    if (r.count) {
      await this.notifications.send({
        userId: t.userId,
        type: 'recurring_paused',
        title: `Recurrente pausado: ${t.description}`.slice(0, 100),
        message: `Se pausó porque ${reason}. Elige otra cuenta o tarjeta y reanúdalo.`,
        referenceId: t.id,
        referenceType: 'recurring_template',
      });
    }
  }

  // Registro automático: true si quedó registrada; false si falló (queda por
  // confirmar con el motivo y se crea una alerta).
  private async registerAuto(t: TemplateWithRefs, occ: OccRow): Promise<boolean> {
    try {
      await this.register(t, occ.id, t.amount!, occ.dueDate, 'registrada_auto');
      return true;
    } catch (e) {
      if (e instanceof HttpException && codeOf(e) === 'ALREADY_CONFIRMED') return true; // otra corrida ya la resolvió
      const code = (e instanceof HttpException && codeOf(e)) || 'ERROR';
      const message = this.messageOf(e);
      await this.prisma.recurringOccurrence.updateMany({
        where: { id: occ.id, status: 'por_confirmar' },
        data: { failureCode: code.slice(0, 40), failureMessage: message.slice(0, 255) },
      });
      await this.notifications.send({
        userId: t.userId,
        type: 'recurring_auto_failed',
        title: `No se registró: ${t.description}`.slice(0, 100),
        message: `${message} Quedó por confirmar (${dateStr(occ.dueDate)}).`,
        referenceId: t.id,
        referenceType: 'recurring_template',
      });
      return false;
    }
  }

  private messageOf(e: unknown): string {
    if (e instanceof HttpException) {
      const r = e.getResponse();
      const m = typeof r === 'object' && r && 'message' in r ? (r as { message: unknown }).message : e.message;
      return Array.isArray(m) ? m.join('; ') : String(m);
    }
    return 'Error inesperado al registrar';
  }

  // Registra el movimiento de la ocurrencia con los servicios reales (tope,
  // excedente, PF1, ciclos, cashback) y la resuelve en la misma transacción.
  private async register(
    t: TemplateWithRefs,
    occurrenceId: string,
    amount: Prisma.Decimal,
    date: Date,
    status: 'confirmada' | 'registrada_auto',
    idem?: IdempotencyScope,
  ): Promise<ConfirmOccurrenceResponse> {
    let response: ConfirmOccurrenceResponse | null = null;
    let finalAmount = amount; // Fase 9-1: un pago de préstamo usa el monto de su fila
    const scope: IdempotencyScope = {
      begin: async (tx) => {
        await idem?.begin(tx);
        await this.lockPending(tx, occurrenceId);
      },
      commit: async (tx, _body) => {
        const occ = await tx.recurringOccurrence.update({
          where: { id: occurrenceId },
          data: { status, amount: finalAmount, movementDate: date, resolvedAt: new Date(), failureCode: null, failureMessage: null },
          include: OCCURRENCE_INCLUDE,
        });
        response = { occurrence: serializeOccurrence(occ) };
        await idem?.commit(tx, response);
      },
    };
    const amountNum = amount.toNumber();
    const day = dateStr(date);
    switch (t.kind) {
      case 'debit_expense':
      case 'debit_deposit':
        await this.debitTx.create(
          t.userId,
          {
            account_id: t.accountId!,
            type: t.kind === 'debit_expense' ? 'expense' : 'deposit',
            amount: amountNum,
            description: t.description,
            transaction_date: day,
            category: (t.kind === 'debit_expense' ? t.category : t.incomeCategory) ?? undefined,
          },
          scope,
          occurrenceId,
          // Fase 10a-2: la renta queda ligada a su inmueble y contrato.
          t.rentalContract ? { propertyId: t.rentalContract.propertyId, rentalContractId: t.rentalContract.id } : undefined,
        );
        break;
      case 'credit_purchase':
        await this.creditTx.create(
          t.userId,
          {
            card_id: t.cardId!,
            transaction_date: day,
            amount: amountNum,
            description: t.description,
            is_installment: false,
            has_cashback: t.cashbackPercentage !== null,
            cashback_percentage: t.cashbackPercentage?.toNumber(),
            category: t.category ?? undefined,
          },
          scope,
          occurrenceId,
        );
        break;
      case 'transfer':
        await this.accounts.transfer(
          t.userId,
          { from_account_id: t.accountId!, to_account_id: t.toAccountId!, amount: amountNum, transaction_date: day },
          scope,
          occurrenceId,
        );
        break;
      case 'loan_payment': {
        // Fase 9-1: pago de préstamo (siempre confirmado): movimiento dividido
        // según la tabla, en la MISMA tx que el estado de la ocurrencia.
        const occ = await this.prisma.recurringOccurrence.findUniqueOrThrow({ where: { id: occurrenceId } });
        await this.prisma.$transaction(async (tx) => {
          await scope.begin(tx);
          const r = await registerLoanPayment(tx, this.accounts, {
            userId: t.userId, loanId: t.loanId!, accountId: t.accountId!, dueDate: occ.dueDate, date, occurrenceId,
          });
          finalAmount = r.amount;
          await scope.commit(tx, null);
        });
        break;
      }
      case 'plan_contribution':
        // Fase 8b-1: aportación VIRTUAL (no mueve dinero): la aportación y el
        // estado de la ocurrencia en la MISMA tx, con la ocurrencia bloqueada.
        await this.prisma.$transaction(async (tx) => {
          await scope.begin(tx);
          const plan = await tx.plan.findFirst({ where: { id: t.planId!, userId: t.userId } });
          if (!plan || plan.status !== 'active') throw templatePaused('La meta ya no está activa');
          await tx.planContribution.create({
            data: { userId: t.userId, planId: t.planId!, date, amount, note: t.description.slice(0, 255), recurringOccurrenceId: occurrenceId },
          });
          await scope.commit(tx, null);
        });
        break;
    }
    return response!;
  }

  // Bloquea la ocurrencia y exige que siga por confirmar.
  private async lockPending(tx: Tx, occurrenceId: string): Promise<void> {
    const [row] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text AS status FROM recurring_occurrences WHERE id = ${occurrenceId} FOR UPDATE`;
    if (!row) throw notFound('Ocurrencia no encontrada');
    if (row.status !== 'por_confirmar') throw alreadyConfirmed();
  }

  // ── Confirmar / omitir (por plantilla y fecha) ──

  private async templateFor(userId: string, templateId: string): Promise<TemplateWithRefs> {
    const t = await this.prisma.recurringTemplate.findFirst({ where: { id: templateId, userId }, include: TEMPLATE_INCLUDE });
    if (!t) throw notFound('Plantilla no encontrada');
    return t;
  }

  // La ocurrencia (plantilla, fecha), creándola si aún no se generó. Solo fechas
  // de la regla y hasta MAX_CONFIRM_AHEAD_DAYS en el futuro. Crear una nueva en
  // una plantilla pausada o eliminada → 409 TEMPLATE_PAUSED (las ya generadas sí
  // se pueden confirmar u omitir).
  private async occurrenceFor(t: TemplateWithRefs, dateParam: string, today: Date): Promise<OccRow> {
    let due: Date;
    try {
      due = parseCivilDateOnly(dateParam);
    } catch {
      throw validationError('La fecha de la ocurrencia debe ser YYYY-MM-DD');
    }
    const existing = await this.prisma.recurringOccurrence.findUnique({
      where: { templateId_dueDate: { templateId: t.id, dueDate: due } },
    });
    if (existing) return existing;
    if (t.archivedAt || t.status !== RecurringStatus.active) throw templatePaused();
    if (!isRuleDate(ruleOf(t), due)) throw validationError('Esa fecha no corresponde a la plantilla');
    if (due.getTime() > addDays(today, MAX_CONFIRM_AHEAD_DAYS).getTime()) {
      throw validationError(`Solo se puede confirmar hasta ${MAX_CONFIRM_AHEAD_DAYS} días antes`);
    }
    await this.prisma.recurringOccurrence.createMany({
      data: [{ userId: t.userId, templateId: t.id, dueDate: due }],
      skipDuplicates: true,
    });
    return this.prisma.recurringOccurrence.findUniqueOrThrow({
      where: { templateId_dueDate: { templateId: t.id, dueDate: due } },
    });
  }

  async confirm(
    userId: string,
    templateId: string,
    date: string,
    dto: { amount?: number; date?: string },
    idem?: IdempotencyScope,
    now = new Date(),
  ): Promise<ConfirmOccurrenceResponse> {
    const today = civilToday(now);
    const t = await this.templateFor(userId, templateId);
    const occ = await this.occurrenceFor(t, date, today);
    if (occ.status !== 'por_confirmar') throw alreadyConfirmed();
    let amount: Prisma.Decimal;
    if (dto.amount !== undefined) amount = new Prisma.Decimal(dto.amount);
    else if (t.amount) amount = t.amount;
    else throw validationError('Esta plantilla es de monto variable: indica el monto');
    let movementDate: Date;
    try {
      // Por omisión la fecha de la ocurrencia (o hoy, si se confirma por adelantado).
      movementDate = dto.date
        ? parseCivilDateOnly(dto.date)
        : occ.dueDate.getTime() > today.getTime()
          ? today
          : occ.dueDate;
    } catch {
      throw validationError('date debe ser una fecha válida (YYYY-MM-DD)');
    }
    return this.register(t, occ.id, amount, movementDate, 'confirmada', idem);
  }

  async skip(userId: string, templateId: string, date: string, idem?: IdempotencyScope, now = new Date()): Promise<SkipOccurrenceResponse> {
    const today = civilToday(now);
    const t = await this.templateFor(userId, templateId);
    // Fase 9-1: un pago de préstamo no se omite (su fila quedaría pendiente sin forma de pagarla).
    if (t.kind === 'loan_payment') throw validationError('El pago de un préstamo no se omite: confírmalo cuando lo hagas');
    const occ = await this.occurrenceFor(t, date, today);
    if (occ.status !== 'por_confirmar') throw alreadyConfirmed();
    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      await this.lockPending(tx, occ.id);
      const updated = await tx.recurringOccurrence.update({
        where: { id: occ.id },
        data: { status: 'omitida', resolvedAt: new Date(), failureCode: null, failureMessage: null },
        include: OCCURRENCE_INCLUDE,
      });
      const body: SkipOccurrenceResponse = { occurrence: serializeOccurrence(updated) };
      await idem?.commit(tx, body);
      return body;
    });
  }

  // ── Consultas ──

  // Por confirmar de plantillas no eliminadas (de la más antigua a la más nueva).
  async pending(userId: string, now = new Date()): Promise<PendingOccurrence[]> {
    const today = civilToday(now);
    const rows = await this.prisma.recurringOccurrence.findMany({
      where: { userId, status: 'por_confirmar', template: { archivedAt: null } },
      include: { ...OCCURRENCE_INCLUDE, template: { include: TEMPLATE_INCLUDE } },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    });
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.templateId, (counts.get(r.templateId) ?? 0) + 1);
    return rows.map((r) => ({
      ...serializeOccurrence(r as OccurrenceWithLinks),
      template: serializeTemplate(r.template, today, counts.get(r.templateId) ?? 0),
    }));
  }

  // Eventos del calendario de avisos locales: fechas de las plantillas en modo
  // confirmar dentro de [hoy, hoy + days) y las pendientes vencidas (hoy).
  async scheduleEvents(userId: string, today: Date, days: number, money: (d: Prisma.Decimal) => string): Promise<ScheduledEvent[]> {
    const last = addDays(today, days - 1);
    const templates = await this.prisma.recurringTemplate.findMany({
      where: { userId, archivedAt: null },
      include: TEMPLATE_INCLUDE,
    });
    const resolved = await this.prisma.recurringOccurrence.findMany({
      where: { userId, dueDate: { gte: today, lte: last }, status: { not: 'por_confirmar' } },
      select: { templateId: true, dueDate: true },
    });
    const done = new Set(resolved.map((r) => `${r.templateId}:${dateStr(r.dueDate)}`));
    const pendingPast = await this.prisma.recurringOccurrence.findMany({
      where: { userId, status: 'por_confirmar', dueDate: { lt: today }, template: { archivedAt: null } },
      include: { template: true },
    });
    const events: ScheduledEvent[] = [];
    const body = (amount: Prisma.Decimal | null) =>
      amount ? `Monto: ${money(amount)}. Tócalo para confirmarlo.` : 'Monto variable: captúralo al confirmar.';
    for (const t of templates) {
      if (t.status !== RecurringStatus.active || t.mode !== 'confirm') continue;
      for (const d of nextDates(ruleOf(t), today, 400)) {
        if (d.getTime() > last.getTime()) break;
        const key = `${t.id}:${dateStr(d)}`;
        if (done.has(key)) continue;
        events.push({
          id: `recurring:${key}`,
          type: 'recurring_due',
          date: dateStr(d),
          // Fase 10a-2: la renta avisa como cobro del inmueble (mismo flujo de confirmación).
          title: t.rentalContract ? `Cobro de renta: ${t.rentalContract.property.name}` : `Por confirmar: ${t.description}`,
          body: body(t.amount),
          target: { screen: 'recurring', id: t.id, date: dateStr(d) },
        });
      }
    }
    // Pendientes de días anteriores (también automáticos que fallaron): aviso hoy.
    for (const o of pendingPast) {
      const due = dateStr(o.dueDate);
      events.push({
        id: `recurring:${o.templateId}:${due}`,
        type: 'recurring_due',
        date: dateStr(today),
        title: `Pendiente desde el ${due}: ${o.template.description}`,
        body: o.failureMessage ? `No se registró solo: ${o.failureMessage}` : body(o.template.amount),
        target: { screen: 'recurring', id: o.templateId, date: due },
      });
    }
    return events;
  }
}
