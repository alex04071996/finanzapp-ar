import { Injectable } from '@nestjs/common';
import { PeriodStatus, Prisma } from '@prisma/client';
import type { NotificationScheduleResponse } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { CyclesService } from '../../credit/cycles/cycles.service';
import { civilToday } from '../../common/timezone';
import { buildSchedule, buildTermEvents } from './build-schedule';
import { estimate } from '../../investments/term-calc';
import { ratesOf, termsOf } from '../../investments/term-ledger';
import { RecurringOccurrencesService } from '../../recurring/recurring-occurrences.service';
import { ExpectedDividendsService } from '../../brokers/expected-dividends.service';
import { JobsService } from '../../jobs/jobs.service';

// Fase 5: calendario de notificaciones locales del móvil (sustituye a ntfy).
// Deuda por tarjeta con computeCardBalances (la misma fuente que el resto).
@Injectable()
export class ScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cycles: CyclesService,
    private readonly config: InstanceConfigService,
    private readonly recurring: RecurringOccurrencesService, // Fase 8a-1
    private readonly dividends: ExpectedDividendsService, // Fase 10b-1
    private readonly jobs: JobsService, // Fase 11-1
  ) {}

  async schedule(userId: string, days: number, now = new Date()): Promise<NotificationScheduleResponse> {
    const { currency, locale, timezone } = this.config.get();
    const fmt = new Intl.NumberFormat(locale, { style: 'currency', currency });
    const cards = await this.prisma.creditCard.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    const inputs = [];
    for (const card of cards) {
      const b = await this.cycles.computeCardBalances(card.id);
      inputs.push({
        id: card.id,
        name: card.name,
        cutOffDay: card.cutOffDay,
        reminderDaysBefore: card.reminderDaysBefore,
        previous: b.prevWithDebt ? { paymentDue: b.prevWithDebt.paymentDue, debt: b.prevDebt } : null,
        open: b.open ? { endDate: b.open.endDate, paymentDue: b.open.paymentDue, debt: b.currentDebt } : null,
      });
    }
    const hasOpenPeriod =
      (await this.prisma.monthlyPeriod.count({ where: { userId, status: PeriodStatus.open } })) > 0;
    const money = (d: Prisma.Decimal) => fmt.format(d.toNumber());
    const today = civilToday(now);
    const events = buildSchedule({ today, days, cards: inputs, hasOpenPeriod, money });
    // Fase 8a-1: ocurrencias recurrentes por confirmar (plantillas en modo confirmar).
    events.push(...(await this.recurring.scheduleEvents(userId, today, days, money)));
    // Fase 10a-1: vencimientos de inversiones a plazo.
    const terms = await this.prisma.termInvestment.findMany({ where: { userId, status: 'active' } });
    events.push(
      ...buildTermEvents(
        today,
        days,
        terms.map((t) => ({ id: t.id, institution: t.institution, maturityDate: t.maturityDate, capital: t.amount, netEstimate: new Prisma.Decimal(estimate(termsOf(t), ratesOf(t), today).net_interest) })),
        money,
      ),
    );
    // Fase 10b-1: fecha estimada de los dividendos esperados.
    events.push(...(await this.dividends.scheduleEvents(userId, today, days)));
    // Fase 11-1: cobros esperados de trabajos abiertos (con pendiente).
    events.push(...(await this.jobs.scheduleEvents(userId, today, days)));
    events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    return { generated_at: now.toISOString(), timezone, days, events };
  }
}
