import { InvestmentsService } from '../investments/investments.service';
import { ExpectedDividendsService } from '../brokers/expected-dividends.service';
import { JobsService } from '../jobs/jobs.service';
import { BudgetService } from '../budget/budget.service';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { CronJob } from 'cron';
import { CreditCycle, CycleStatus, NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SnapshotsService } from '../snapshots/snapshots.service';
import { cleanupExpiredSessions, cleanupInactiveMobileSessions } from '../auth/session/session-cleanup';
import { cleanupIdempotencyKeys } from '../common/idempotency/idempotency.service';
import { cleanupClientErrors } from '../client-errors/client-errors.service';
import {
  InstanceConfigService,
  CONFIG_TIMEZONE_CHANGED,
} from '../instance-config/instance-config.service';
import { RecurringSuggestionsService } from '../recurring/recurring-suggestions.service';
import {
  addDays,
  civilToday,
  clampedDate,
  diffInDays,
  utcParts,
  DEFAULT_TIME_ZONE,
} from '../common/timezone';

// Fallback de emergencia (env TZ_SCHEDULER). Desde v1.2-B la fuente primaria de
// la timezone del scheduler es instance_config en BD, no esta constante.
const TZ = process.env.TZ_SCHEDULER ?? DEFAULT_TIME_ZONE;

// Gatillo maestro del scheduler (Paso 0.7). Default: habilitado. Solo se apaga
// con SCHEDULER_ENABLED="false" explícito (dev). Apagado, los cron jobs NO se
// registran, pero los triggers dev-only (TriggerController) siguen llamando los
// métodos a mano para probar cada tarea sin esperar al cron.
const SCHEDULER_ENABLED = process.env.SCHEDULER_ENABLED !== 'false';

// Tope de ciclos que el catch-up cierra en una sola corrida (2 años de cortes
// mensuales). Salvaguarda contra un bucle infinito si el cálculo de fechas
// devolviera un end_date que no avanza; en operación normal son 0 o 1.
const MAX_ROLLOVER_CATCHUP = 24;

export interface InterestsSummary {
  processed: number;
  subAccountsCreated: number;
}
export interface RemindersSummary {
  payment_reminders: number;
  cutoff_checks: number;
  monthly_reminders: number;
  reconciliations: number;
  maturities: number; // Fase 10a-1
  dividends: number; // Fase 10b-1
  job_payments: number; // Fase 11-1
}
export interface RolloverSummary {
  processed: number;
  closed: { card_id: string; cycle_id: string }[];
}

@Injectable()
export class TasksService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TasksService.name);
  private jobs: CronJob[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly cycles: CyclesService,
    private readonly notifications: NotificationsService,
    private readonly instanceConfigService: InstanceConfigService,
    private readonly snapshots: SnapshotsService,
    private readonly recurring: RecurringOccurrencesService, // Fase 8a-1
    private readonly budget: BudgetService, // Fase 8a-2
    private readonly investments: InvestmentsService, // Fase 10a-1
    private readonly dividends: ExpectedDividendsService, // Fase 10b-1
    private readonly jobsService: JobsService, // Fase 11-1
    private readonly suggestions: RecurringSuggestionsService, // Fase 12-3
  ) {}

  // Arranca los cron jobs con la timezone de instance_config (fallback a TZ).
  // Fase U-1: en onApplicationBootstrap (después de TODOS los onModuleInit), así
  // InstanceConfigService ya cargó la config aunque Nest 11/12 cambie el orden de
  // los onModuleInit entre módulos.
  onApplicationBootstrap(): void {
    const timezone = this.instanceConfigService.get()?.timezone ?? TZ;
    this.startJobs(timezone);
    // Fase 8a-1: al arrancar, recupera las ocurrencias recurrentes que falten
    // (idempotente; respeta SCHEDULER_ENABLED como los jobs).
    if (SCHEDULER_ENABLED) {
      void this.recurring.generateAll().catch((e) => this.logger.error('[Scheduler] recurrentes al arrancar falló', e));
    }
  }

  // Recarga los jobs cuando el usuario cambia la timezone en Ajustes. El evento
  // lo emite InstanceConfigService.update() → sin dependencia circular.
  @OnEvent(CONFIG_TIMEZONE_CHANGED)
  handleTimezoneChanged(newTimezone: string): void {
    this.startJobs(newTimezone);
  }

  // (Re)crea los tres cron jobs con la timezone dada. Detiene los previos para
  // que un cambio de zona no deje jobs duplicados corriendo con la vieja TZ.
  private startJobs(timezone: string): void {
    this.jobs.forEach((j) => j.stop());
    this.jobs = [];

    // Paso 0.7: en dev (SCHEDULER_ENABLED=false) no se registran los cron jobs.
    // Cubre tanto el arranque (onModuleInit) como la recarga por cambio de TZ.
    if (!SCHEDULER_ENABLED) {
      this.logger.warn('[Scheduler] deshabilitado (SCHEDULER_ENABLED=false) — los cron jobs no se registran');
      return;
    }

    // El onTick de cron espera void|Promise<void>; los jobs devuelven su summary,
    // así que se descarta con void y se capturan errores (fire-and-forget, como
    // hacía @Cron) para no dejar una promesa rechazada sin manejar.
    const run = (label: string, fn: () => Promise<unknown>) => () => {
      void fn().catch((e) => this.logger.error(`[Scheduler] ${label} falló`, e));
    };

    this.jobs.push(
      new CronJob(
        '5 0 * * *',
        run('applyDailyInterests', () => this.applyDailyInterests()),
        null,
        true,
        timezone,
      ),
      new CronJob(
        '0 8 * * *',
        run('handleDailyReminders', () => this.handleDailyReminders()),
        null,
        true,
        timezone,
      ),
      new CronJob(
        '5 0 * * *',
        run('autoCycleRollover', () => this.autoCycleRollover()),
        null,
        true,
        timezone,
      ),
      // Snapshot mensual de patrimonio a las 00:01 (Fix P1): ANTES de los jobs
      // de 00:05, para que el interés posteado el día 1 pertenezca al mes nuevo.
      new CronJob(
        '1 0 * * *',
        run('captureMonthlySnapshots', () =>
          this.snapshots.captureMonthlySnapshots(),
        ),
        null,
        true,
        timezone,
      ),
      // Snapshot DIARIO (Fase 3b) a las 00:01: guarda el CIERRE de ayer, antes
      // de los intereses de 00:05 (mismo criterio que el mensual). Catch-up
      // idempotente de días faltantes (source=late).
      new CronJob(
        '1 0 * * *',
        run('captureDailySnapshots', () => this.snapshots.captureDailySnapshots()),
        null,
        true,
        timezone,
      ),
      // Fase 8a-1: ocurrencias recurrentes a las 00:10 (tras intereses y cierre de
      // ciclos de 00:05: una compra automática cae en el ciclo correcto). Recupera
      // días faltantes; idempotente.
      new CronJob(
        '10 0 * * *',
        run('generateRecurring', async () => {
          const r = await this.recurring.generateAll();
          this.logger.log(`[Scheduler] Recurrentes: ${r.created} ocurrencias, ${r.auto} automáticas, ${r.failed} fallidas`);
          // Fase 8a-2: umbrales del presupuesto (tras los automáticos del día).
          const n = await this.budget.evaluateAll();
          this.logger.log(`[Scheduler] Presupuesto: umbrales evaluados para ${n} usuario(s)`);
        }),
        null,
        true,
        timezone,
      ),
      // Fase 4: limpieza de sesiones vencidas a las 03:30 (tras el respaldo de 03:00)
      // y, desde la Fase 6-1, de las claves de idempotencia (30 días); Fix C1: errores de la app (90 días).
      new CronJob(
        '30 3 * * *',
        run('cleanupExpiredSessions', async () => {
          const n = await cleanupExpiredSessions(this.prisma);
          this.logger.log(`[Scheduler] Sesiones vencidas borradas: ${n}`);
          // Fase 13-2 (M-1/L-5): sesiones móviles con 14+ días sin actividad.
          const im = await cleanupInactiveMobileSessions(this.prisma);
          this.logger.log(`[Scheduler] Sesiones móviles inactivas (14+ días) borradas: ${im}`);
          // Fase 6-1: claves de idempotencia de más de 30 días.
          const k = await cleanupIdempotencyKeys(this.prisma);
          this.logger.log(`[Scheduler] Claves de idempotencia vencidas borradas: ${k}`);
          // Fix C1: errores de la app de más de 90 días.
          const ce = await cleanupClientErrors(this.prisma);
          this.logger.log(`[Scheduler] Errores de la app vencidos borrados: ${ce}`);
          // Fase 12-1: alertas leídas más allá de las 30 más recientes por usuario.
          const al = await this.notifications.pruneHistory();
          this.logger.log(`[Scheduler] Alertas leídas antiguas borradas: ${al}`);
        }),
        null,
        true,
        timezone,
      ),
      // Fase 12-3: detección de recurrentes a las 03:45 (todos los usuarios; una alerta agrupada si hay nuevas).
      new CronJob(
        '45 3 * * *',
        run('detectRecurring', async () => {
          const r = await this.suggestions.scanAll();
          this.logger.log(`[Scheduler] Recurrentes detectados: ${r.new_suggestions} nuevas (${r.users} usuarios)`);
        }),
        null,
        true,
        timezone,
      ),
    );

    this.logger.log(`[Scheduler] Iniciado con TZ: ${timezone}`);
  }

  // ───────────── JOB 1: intereses diarios (00:05) ─────────────
  async applyDailyInterests(): Promise<InterestsSummary> {
    let processed = 0;
    let subAccountsCreated = 0;

    // Primero las cuentas principales de inversión con configuración.
    const principals = await this.prisma.debitAccount.findMany({
      where: {
        type: 'investment',
        isSubAccount: false,
        archivedAt: null, // Fix H1
        investmentConfig: { isNot: null },
      },
      include: { investmentConfig: true },
    });
    for (const account of principals) {
      const result = await this.accounts.calculateAndApplyInterest(account);
      processed++;
      if (result.subAccountCreated) {
        subAccountsCreated++;
        await this.notifications.sendSubAccountCreated(account.userId, account);
      }
    }

    // Después las sub-cuentas que el usuario ya configuró.
    const subs = await this.prisma.debitAccount.findMany({
      where: {
        type: 'investment',
        isSubAccount: true,
        archivedAt: null, // Fix H1
        investmentConfig: { isNot: null },
      },
      include: { investmentConfig: true },
    });
    for (const sub of subs) {
      await this.accounts.calculateAndApplyInterest(sub);
      processed++;
    }

    this.logger.log(`Intereses aplicados: ${processed} cuentas procesadas`);
    return { processed, subAccountsCreated };
  }

  // ───────────── JOB 1B: auto-cierre de ciclos (00:05) ─────────────
  // Cron propio a la misma hora que los intereses (no embebido en
  // applyDailyInterests para no acoplar el trigger de pruebas /interests).
  async autoCycleRollover(): Promise<RolloverSummary> {
    const today = civilToday(new Date());
    // Fix H1: las tarjetas archivadas no generan ciclos ni recordatorios.
    const cards = await this.prisma.creditCard.findMany({ where: { archivedAt: null } });
    const closed: { card_id: string; cycle_id: string }[] = [];

    for (const card of cards) {
      let open = await this.prisma.creditCycle.findFirst({
        where: { cardId: card.id, status: CycleStatus.open },
      });

      if (!open) {
        // Sin ciclo abierto: se cae a comparar el día de corte.
        if (utcParts(today).day !== card.cutOffDay) continue;
        const dates = this.cycles.computeCurrentCycleDates(
          card.cutOffDay,
          card.paymentDueDay,
          addDays(today, 1),
        );
        const exists = await this.prisma.creditCycle.findFirst({
          where: { cardId: card.id, startDate: dates.start_date },
        });
        if (!exists) {
          await this.prisma.creditCycle.create({
            data: {
              userId: card.userId,
              cardId: card.id,
              startDate: dates.start_date,
              endDate: dates.end_date,
              paymentDue: dates.payment_due,
              totalCharged: 0,
              totalPaid: 0,
              status: CycleStatus.open,
            },
          });
        }
        continue;
      }

      // ★ Catch-up: cerrar TODOS los ciclos vencidos (hoy >= end_date), no
      // solo el del día exacto del corte. Antes se comparaba por igualdad
      // (hoy === end_date): si el cron no corría ese día concreto (contenedor
      // caído, deploy, error), la condición no volvía a cumplirse nunca y el
      // ciclo quedaba abierto para siempre (bug real: una tarjeta, 34 días).
      // Cada vuelta cierra un ciclo y crea el siguiente ANCLADO en el end_date
      // del que se cierra (computeNextCycleDates), no en hoy: así no se saltan
      // los ciclos intermedios cuando hay varios cortes acumulados.
      let iterations = 0;
      while (
        open &&
        today.getTime() >= open.endDate.getTime() &&
        iterations < MAX_ROLLOVER_CATCHUP
      ) {
        iterations += 1;
        const current = open;
        const dates = this.cycles.computeNextCycleDates(
          card.cutOffDay,
          card.paymentDueDay,
          current.endDate,
        );

        // Near-cutoff ANTES de cerrar (la notificación se envía post-commit).
        const nearStart = addDays(current.endDate, -3);
        const near = await this.prisma.creditTransaction.findMany({
          where: {
            cycleId: current.id,
            transactionDate: { gte: nearStart, lte: current.endDate },
          },
        });

        // Mutaciones de BD atómicas (cerrar + decrementar cuotas + nuevo ciclo).
        await this.prisma.$transaction(async (tx) => {
          // H-1: mismo candado que `registerPayment` (cycles.service.ts) —
          // un pago en vivo y este corte automático no pueden pisarse.
          await tx.$queryRaw`SELECT id FROM credit_cards WHERE id = ${card.id} FOR UPDATE`;
          const total = await this.cycles.calculateCycleTotal(
            current.id,
            card.id,
            tx,
          );
          await tx.creditCycle.update({
            where: { id: current.id },
            data: {
              status: CycleStatus.closed,
              totalCharged: total,
              closedAt: new Date(),
            },
          });
          await tx.creditTransaction.updateMany({
            where: {
              cardId: card.id,
              isInstallment: true,
              installmentsRemaining: { gt: 0 },
            },
            data: { installmentsRemaining: { decrement: 1 } },
          });
          const exists = await tx.creditCycle.findFirst({
            where: {
              cardId: card.id,
              startDate: dates.start_date,
              NOT: { id: current.id },
            },
          });
          if (!exists) {
            await tx.creditCycle.create({
              data: {
                userId: card.userId,
                cardId: card.id,
                startDate: dates.start_date,
                endDate: dates.end_date,
                paymentDue: dates.payment_due,
                totalCharged: 0,
                totalPaid: 0,
                status: CycleStatus.open,
              },
            });
          }
        });

        closed.push({ card_id: card.id, cycle_id: current.id });

        // Notificación near-cutoff post-commit (idempotente: máx. 1 por 24h).
        // El guard de 24h evita ráfagas cuando el catch-up cierra varios ciclos.
        if (near.length > 0) {
          const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
          // Fase 12-1: contra el registro de enviadas (las alertas leídas viejas se borran).
          const already = await this.prisma.notificationKey.findFirst({
            where: {
              referenceId: card.id,
              type: NotificationType.cut_off_proximity_check,
              lastSentAt: { gte: since },
            },
          });
          if (!already) {
            await this.notifications.sendCutOffProximityCheck(
              card.userId,
              card,
              near,
            );
          }
        }

        // Releer el ciclo abierto: si el recién creado también está vencido,
        // la siguiente vuelta lo cierra hasta quedar en el futuro.
        open = await this.prisma.creditCycle.findFirst({
          where: { cardId: card.id, status: CycleStatus.open },
        });
      }

      if (iterations >= MAX_ROLLOVER_CATCHUP) {
        this.logger.warn(
          `Catch-up de ciclos detenido en el límite (${MAX_ROLLOVER_CATCHUP}) para la tarjeta ${card.name}`,
        );
      }
    }

    this.logger.log(`Ciclos rollover: ${cards.length} tarjetas procesadas`);
    return { processed: cards.length, closed };
  }

  // ───────────── JOB 2: recordatorios y alertas (08:00) ─────────────
  async handleDailyReminders(): Promise<RemindersSummary> {
    const today = civilToday(new Date());
    const { year, month, day } = utcParts(today);
    const summary: RemindersSummary = {
      payment_reminders: 0,
      cutoff_checks: 0,
      monthly_reminders: 0,
      reconciliations: 0,
      maturities: 0,
      dividends: 0,
      job_payments: 0,
    };

    // Fix H1: las tarjetas archivadas no generan ciclos ni recordatorios.
    const cards = await this.prisma.creditCard.findMany({ where: { archivedAt: null } });

    // 2A — recordatorios de pago de crédito.
    for (const card of cards) {
      let due = clampedDate(year, month, card.paymentDueDay);
      if (due.getTime() < today.getTime()) {
        due = clampedDate(year, month + 1, card.paymentDueDay);
      }
      const daysUntil = diffInDays(due, today);
      if (daysUntil === card.reminderDaysBefore) {
        const balances = await this.cycles.computeCardBalances(card.id);
        if (balances.prevDebt.greaterThan(0)) {
          await this.notifications.sendCreditPaymentReminder(
            card.userId,
            card,
            daysUntil,
            balances.prevDebt.toFixed(2),
          );
          summary.payment_reminders++;
        }
      }
    }

    // 2B — alerta de corte (compras near-cutoff hoy = día de corte).
    for (const card of cards) {
      const openCycle = await this.prisma.creditCycle.findFirst({
        where: { cardId: card.id, status: CycleStatus.open },
      });
      if (openCycle && openCycle.endDate.getTime() === today.getTime()) {
        const nearStart = addDays(openCycle.endDate, -3);
        const near = await this.prisma.creditTransaction.findMany({
          where: {
            cycleId: openCycle.id,
            transactionDate: { gte: nearStart, lte: openCycle.endDate },
          },
        });
        if (near.length > 0) {
          await this.notifications.sendCutOffProximityCheck(
            card.userId,
            card,
            near,
          );
          summary.cutoff_checks++;
        }
      }
    }

    // 2C — recordatorio de corte mensual (día 1).
    if (day === 1) {
      const openPeriods = await this.prisma.monthlyPeriod.findMany({
        where: { status: 'open' },
        distinct: ['userId'],
        select: { userId: true },
      });
      for (const p of openPeriods) {
        await this.notifications.sendMonthlyReminder(p.userId);
        summary.monthly_reminders++;
      }
    }

    // 2D — reconciliación post-pago (ciclo cerrado con diferencia, plazo vencido).
    const closedCycles = await this.prisma.creditCycle.findMany({
      where: { status: CycleStatus.closed, paymentDue: { lt: today } },
      include: { card: true },
    });
    for (const cycle of closedCycles) {
      if (cycle.totalCharged.equals(cycle.totalPaid)) continue;
      const existing = await this.prisma.notificationKey.findFirst({ // Fase 12-1: registro de enviadas
        where: {
          referenceId: cycle.id,
          type: 'post_payment_reconciliation',
        },
      });
      if (existing) continue;
      await this.notifications.sendPostPaymentReconciliation(
        cycle.card.userId,
        cycle.card,
        cycle as CreditCycle,
      );
      summary.reconciliations++;
    }

    // 2E — Fase 10a-1: vencimiento de inversiones a plazo (una vez por inversión;
    // si el job no corrió el día del vencimiento, al día siguiente).
    for (const a of await this.investments.maturityAlerts()) {
      await this.notifications.send({ userId: a.userId, type: 'term_investment_maturity', title: a.title, message: a.message, referenceId: a.id, referenceType: 'term_investment' });
      summary.maturities++;
    }

    // 2F — Fase 10b-1: dividendos esperados por confirmar (una vez por casa, emisora y mes).
    for (const a of await this.dividends.dueAlerts()) {
      await this.notifications.send({ userId: a.userId, type: 'dividend_due', title: a.title, message: a.message, referenceId: a.key, referenceType: 'broker_dividend' });
      summary.dividends++;
    }

    // 2G — Fase 11-1: cobros esperados de trabajos que vencen hoy (una vez por cobro esperado).
    for (const a of await this.jobsService.dueAlerts()) {
      await this.notifications.send({ userId: a.userId, type: 'job_payment_due', title: a.title, message: a.message, referenceId: a.key, referenceType: 'job_expected_payment' });
      summary.job_payments++;
    }

    this.logger.log(
      `Recordatorios → pago:${summary.payment_reminders} corte:${summary.cutoff_checks} mensual:${summary.monthly_reminders} reconc:${summary.reconciliations} vencimientos:${summary.maturities} dividendos:${summary.dividends} cobros:${summary.job_payments}`,
    );
    return summary;
  }
}
