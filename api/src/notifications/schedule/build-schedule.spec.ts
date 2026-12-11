import { Prisma } from '@prisma/client';
import { dateOnly } from '../../common/timezone';
import { buildSchedule, buildTermEvents, nextCutoff, type ScheduleCardInput, type ScheduleInput } from './build-schedule';

const D = (s: string) => new Prisma.Decimal(s);
const d = (y: number, m: number, day: number) => dateOnly(y, m - 1, day); // m 1–12
const money = (x: Prisma.Decimal) => `$${x.toFixed(2)}`;

const card = (over: Partial<ScheduleCardInput> = {}): ScheduleCardInput => ({
  id: 'k1',
  name: 'Banco Sur',
  cutOffDay: 12,
  reminderDaysBefore: 2,
  previous: { paymentDue: d(2026, 12, 2), debt: D('1500.00') },
  open: { endDate: d(2026, 12, 12), paymentDue: d(2027, 1, 2), debt: D('300.00') },
  ...over,
});
const input = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  today: d(2026, 11, 24),
  days: 60,
  cards: [card()],
  hasOpenPeriod: true,
  money,
  ...over,
});
const ids = (i: ScheduleInput) => buildSchedule(i).map((e) => `${e.date} ${e.id.split(':')[0]}`);

describe('calendario de notificaciones locales (Fase 5)', () => {
  it('avisos de pago (anterior con monto y actual), cortes y corte mensual dentro de la ventana', () => {
    expect(ids(input())).toEqual([
      '2026-11-30 pay-reminder',
      '2026-12-01 monthly-cut',
      '2026-12-02 pay-due',
      '2026-12-12 cutoff',
      '2026-12-31 pay-reminder',
      '2027-01-01 monthly-cut',
      '2027-01-02 pay-due',
      '2027-01-12 cutoff',
    ]);
    const ev = buildSchedule(input());
    expect(ev[0]).toMatchObject({ title: 'Pago de Banco Sur en 2 días', body: 'Fecha límite: 02/12. Deuda a pagar: $1500.00.', target: { screen: 'credit_card', id: 'k1' } });
    expect(ev.find((e) => e.date === '2027-01-02')!.body).toContain('Revisa el monto al corte');
    expect(ev.find((e) => e.type === 'monthly_cut')!.body).toContain('cerrar noviembre');
  });

  it('ids estables entre llamadas (mismos datos → mismos ids y contenido)', () => {
    expect(buildSchedule(input())).toEqual(buildSchedule(input()));
    expect(buildSchedule(input()).map((e) => e.id)).toContain('pay-due:k1:2026-12-02');
  });

  it('solo hay avisos de pago cuando hay deuda', () => {
    const none = card({ previous: null, open: { endDate: d(2026, 12, 12), paymentDue: d(2027, 1, 2), debt: D('0') } });
    const types = buildSchedule(input({ cards: [none] })).map((e) => e.type);
    expect(types).not.toContain('payment_reminder');
    expect(types).not.toContain('payment_due');
    expect(types).toContain('cutoff_review');
  });

  it('fin de mes: corte el 31 → 30 en noviembre/abril y 28/29 en febrero', () => {
    expect(nextCutoff(d(2026, 10, 31), 31)).toEqual(d(2026, 11, 30));
    expect(nextCutoff(d(2027, 1, 31), 31)).toEqual(d(2027, 2, 28));
    expect(nextCutoff(d(2028, 1, 31), 31)).toEqual(d(2028, 2, 29)); // bisiesto
    expect(nextCutoff(d(2027, 2, 28), 31)).toEqual(d(2027, 3, 31)); // vuelve al 31
    expect(nextCutoff(d(2026, 12, 31), 31)).toEqual(d(2027, 1, 31)); // cambio de año
    const c31 = card({ cutOffDay: 31, previous: null, open: { endDate: d(2027, 1, 31), paymentDue: d(2027, 2, 20), debt: D('10') } });
    const cuts = buildSchedule(input({ today: d(2027, 1, 20), days: 75, cards: [c31], hasOpenPeriod: false }))
      .filter((e) => e.type === 'cutoff_review')
      .map((e) => e.date);
    expect(cuts).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
  });

  it('el aviso cruza de mes (límite el día 1 con 3 días de anticipación)', () => {
    const c = card({ reminderDaysBefore: 3, previous: { paymentDue: d(2027, 3, 1), debt: D('50') }, open: null });
    const ev = buildSchedule(input({ today: d(2027, 2, 20), days: 30, cards: [c], hasOpenPeriod: false }));
    expect(ev.map((e) => `${e.date} ${e.type}`)).toEqual(['2027-02-26 payment_reminder', '2027-03-01 payment_due']);
    expect(ev[0]!.title).toBe('Pago de Banco Sur en 3 días');
  });

  it('ventana: nada antes de hoy ni después del último día; sin periodo abierto no hay corte mensual', () => {
    const past = card({ previous: { paymentDue: d(2026, 11, 20), debt: D('9') } });
    const ev = buildSchedule(input({ days: 10, cards: [past], hasOpenPeriod: false }));
    expect(ev.every((e) => e.date >= '2026-11-24' && e.date <= '2026-12-03')).toBe(true);
    expect(ev.some((e) => e.type === 'monthly_cut')).toBe(false);
    // Hoy mismo cuenta (el móvil descarta horas ya pasadas).
    expect(buildSchedule(input({ today: d(2026, 12, 2), days: 1 })).map((e) => e.id)).toEqual(['pay-due:k1:2026-12-02']);
  });
});

describe('calendario local — vencimientos de inversiones a plazo (Fase 10a-1)', () => {
  it('un aviso el día del vencimiento, solo dentro de la ventana, con destino a la inversión', () => {
    const items = [
      { id: 'i1', institution: 'Cetesdirecto', maturityDate: d(2026, 12, 10), capital: D('9945.85'), netEstimate: D('47.18') },
      { id: 'i2', institution: 'SOFIPO', maturityDate: d(2027, 3, 1), capital: D('1000'), netEstimate: D('5') }, // fuera
      { id: 'i3', institution: 'Banco', maturityDate: d(2026, 11, 20), capital: D('1'), netEstimate: D('0') }, // ya pasó
    ];
    const ev = buildTermEvents(d(2026, 11, 24), 60, items, money);
    expect(ev).toEqual([
      {
        id: 'term-maturity:i1:2026-12-10',
        type: 'term_maturity',
        date: '2026-12-10',
        title: 'Hoy vence tu inversión en Cetesdirecto',
        body: 'Capital $9945.85; neto estimado $47.18. Registra en la web lo que llegó.',
        target: { screen: 'investment', id: 'i1' },
        alert: { type: 'term_investment_maturity', reference_id: 'i1' }, // Fase 12-1
      },
    ]);
  });
});
