import { Prisma } from '@prisma/client';
import type { ScheduledEvent } from '@finanzapp/contracts';
import { addDays, clampedDate, diffInDays, utcParts } from '../../common/timezone';
import { dateStr } from '../../common/serialize';

// ─────────────────────────────────────────────────────────────────────────
// Fase 5 — calendario de notificaciones locales (función PURA, probada).
// Fechas reales de los ciclos guardados (paymentDue / endDate); los cortes
// siguientes con la misma fórmula que computeNextCycleDates y clampedDate
// (día 31 en un mes de 30 → 30; en febrero → 28/29). Ids estables por
// (tipo, tarjeta, fecha) para que el móvil reprograme de forma idempotente.
// Avisos de pago SOLO si hay deuda (decisión del usuario):
//  - ciclo cerrado con deuda → su fecha límite (con el monto a pagar);
//  - ciclo abierto con cargos → su fecha límite futura (monto aún no final).
// ─────────────────────────────────────────────────────────────────────────

export interface ScheduleCardInput {
  id: string;
  name: string;
  cutOffDay: number;
  reminderDaysBefore: number;
  previous: { paymentDue: Date; debt: Prisma.Decimal } | null; // ciclo cerrado con deuda
  open: { endDate: Date; paymentDue: Date; debt: Prisma.Decimal } | null;
}

export interface ScheduleInput {
  today: Date; // date-only (civil)
  days: number; // ventana [today, today + days)
  cards: ScheduleCardInput[];
  hasOpenPeriod: boolean; // hay corte mensual de débito que hacer
  money: (d: Prisma.Decimal) => string;
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const dm = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

// Corte siguiente al que termina en `end` (misma fórmula que CyclesService.computeNextCycleDates).
export function nextCutoff(end: Date, cutOffDay: number): Date {
  const p = utcParts(end);
  return clampedDate(p.year, p.month + 1, cutOffDay);
}

export function buildSchedule(input: ScheduleInput): ScheduledEvent[] {
  const { today } = input;
  const last = addDays(today, input.days - 1);
  const inWindow = (d: Date) => d.getTime() >= today.getTime() && d.getTime() <= last.getTime();
  const events: ScheduledEvent[] = [];

  const payment = (card: ScheduleCardInput, due: Date, debt: Prisma.Decimal, closed: boolean) => {
    if (!debt.greaterThan(0)) return;
    const amount = closed ? ` Deuda a pagar: ${input.money(debt)}.` : ' Revisa el monto al corte.';
    const reminder = addDays(due, -card.reminderDaysBefore);
    if (inWindow(reminder) && reminder.getTime() < due.getTime()) {
      const n = diffInDays(due, reminder);
      events.push({
        id: `pay-reminder:${card.id}:${dateStr(due)}`,
        type: 'payment_reminder',
        date: dateStr(reminder),
        title: `Pago de ${card.name} en ${n} ${n === 1 ? 'día' : 'días'}`,
        body: `Fecha límite: ${dm(due)}.${amount}`,
        target: { screen: 'credit_card', id: card.id },
        alert: { type: 'credit_payment_reminder', reference_id: card.id }, // Fase 12-1
      });
    }
    if (inWindow(due)) {
      events.push({
        id: `pay-due:${card.id}:${dateStr(due)}`,
        type: 'payment_due',
        date: dateStr(due),
        title: `Hoy vence el pago de ${card.name}`,
        body: `Fecha límite de pago: hoy.${amount}`,
        target: { screen: 'credit_card', id: card.id },
        alert: { type: 'credit_payment_reminder', reference_id: card.id }, // Fase 12-1
      });
    }
  };

  for (const card of input.cards) {
    if (card.previous) payment(card, card.previous.paymentDue, card.previous.debt, true);
    if (card.open) {
      payment(card, card.open.paymentDue, card.open.debt, false);
      for (let cut = card.open.endDate; cut.getTime() <= last.getTime(); cut = nextCutoff(cut, card.cutOffDay)) {
        if (!inWindow(cut)) continue;
        events.push({
          id: `cutoff:${card.id}:${dateStr(cut)}`,
          type: 'cutoff_review',
          date: dateStr(cut),
          title: `Hoy es el corte de ${card.name}`,
          body: 'Revisa las compras de los últimos días: decide en qué ciclo quedan.',
          target: { screen: 'credit_card', id: card.id },
          alert: { type: 'cut_off_proximity_check', reference_id: card.id }, // Fase 12-1
        });
      }
    }
  }

  if (input.hasOpenPeriod) {
    const t = utcParts(today);
    for (let k = 0; ; k++) {
      const first = clampedDate(t.year, t.month + k, 1);
      if (first.getTime() > last.getTime()) break;
      if (!inWindow(first)) continue;
      const prev = utcParts(clampedDate(t.year, t.month + k - 1, 1));
      events.push({
        id: `monthly-cut:${dateStr(first).slice(0, 7)}`,
        type: 'monthly_cut',
        date: dateStr(first),
        title: 'Corte mensual de débito',
        body: `Registra el saldo real de tus cuentas para cerrar ${MONTHS[prev.month]}.`,
        target: { screen: 'monthly_cut' },
      });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

// Fase 10a-1: el día del vencimiento de cada inversión a plazo activa (dentro de la ventana).
export interface ScheduleTermInput {
  id: string;
  institution: string;
  maturityDate: Date;
  capital: Prisma.Decimal;
  netEstimate: Prisma.Decimal;
}

export function buildTermEvents(today: Date, days: number, items: ScheduleTermInput[], money: (d: Prisma.Decimal) => string): ScheduledEvent[] {
  const last = addDays(today, days - 1);
  return items
    .filter((t) => t.maturityDate.getTime() >= today.getTime() && t.maturityDate.getTime() <= last.getTime())
    .map((t) => ({
      id: `term-maturity:${t.id}:${dateStr(t.maturityDate)}`,
      type: 'term_maturity' as const,
      date: dateStr(t.maturityDate),
      title: `Hoy vence tu inversión en ${t.institution}`,
      body: `Capital ${money(t.capital)}; neto estimado ${money(t.netEstimate)}. Registra en la web lo que llegó.`,
      target: { screen: 'investment' as const, id: t.id },
      alert: { type: 'term_investment_maturity' as const, reference_id: t.id }, // Fase 12-1
    }));
}
