import { Prisma } from '@prisma/client';
import { dateOnly } from '../common/timezone';
import { currentValuation, daysBetween, depositHeld, equityOf, netWorthOf, profitability, rentGeneratedThrough, rentSchedule } from './property-calc';

// Fase 10a-2 — casos calculados a mano.
const D = (v: string | number) => new Prisma.Decimal(v);
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('Fase 10a-2 — cálculo de inmuebles', () => {
  it('capital: avalúo 1 500 000 − hipoteca con saldo 900 000 = 600 000', () => {
    expect(equityOf(D(1_500_000), D(900_000)).toFixed(2)).toBe('600000.00');
  });

  it('valor vigente = el avalúo más reciente (fecha; empate → el último capturado)', () => {
    const v = [
      { date: d('2025-06-01'), createdAt: d('2025-06-01'), value: D(1_400_000) },
      { date: d('2026-06-01'), createdAt: d('2026-06-02'), value: D(1_450_000) },
      { date: d('2026-06-01'), createdAt: d('2026-06-03'), value: D(1_500_000) },
      { date: d('2026-01-01'), createdAt: d('2026-11-01'), value: D(9) },
    ];
    expect(currentValuation(v)!.value.toFixed(2)).toBe('1500000.00');
    expect(currentValuation([])).toBeNull();
  });

  it('rentabilidad: renta 8 000 × 12 − gastos 12 000 = 84 000 → 5.6 % sobre 1 500 000 (365 días)', () => {
    const p = profitability({ rents: D(8000).times(12), expenses: D(12_000), value: D(1_500_000), from: d('2025-12-01'), to: d('2026-11-30') });
    expect(p.days).toBe(365);
    expect(p.net.toFixed(2)).toBe('84000.00');
    expect(p.annualYield!.toFixed(2)).toBe('5.60');
    // Medio año con lo mismo → el doble anualizado; sin valor → sin rendimiento.
    expect(profitability({ rents: D(84_000), expenses: D(0), value: D(1_500_000), from: d('2026-01-01'), to: dateOnly(2026, 5, 30) }).days).toBe(181);
    expect(profitability({ rents: D(1), expenses: D(0), value: null, from: d('2026-01-01'), to: d('2026-01-31') }).annualYield).toBeNull();
    expect(daysBetween(d('2026-11-01'), d('2026-11-01'))).toBe(1);
  });

  it('patrimonio total: un depósito en garantía de 8 000 por devolver se resta completo', () => {
    const base = { available: 50_000, term: 10_000, receivable: 2_000, properties: 1_500_000, loansReceived: 900_000, cards: 3_000, depositsHeld: 0 };
    expect(netWorthOf(base).toFixed(2)).toBe('659000.00');
    // Recibir el depósito: entra al disponible (+8 000) y queda como pasivo (−8 000) → el patrimonio no cambia.
    expect(netWorthOf({ ...base, available: 58_000, depositsHeld: 8_000 }).toFixed(2)).toBe('659000.00');
    expect(netWorthOf({ ...base, depositsHeld: 8_000 }).toFixed(2)).toBe('651000.00');
  });

  it('depósito por devolver = recibido − devuelto − retenido', () => {
    expect(depositHeld({ depositReceived: null, depositReturned: null, depositRetained: null }).toFixed(2)).toBe('0.00');
    expect(depositHeld({ depositReceived: D(8000), depositReturned: null, depositRetained: null }).toFixed(2)).toBe('8000.00');
    expect(depositHeld({ depositReceived: D(8000), depositReturned: D(5000), depositRetained: D(3000) }).toFixed(2)).toBe('0.00');
  });

  it('venta a 1 700 000 de una compra de 1 400 000 → ganancia informativa 300 000', () => {
    expect(D(1_700_000).minus(1_400_000).toFixed(2)).toBe('300000.00');
  });

  it('plantilla de la renta: primer cobro y ancla del día (29–31 sin meses "cortos")', () => {
    const today = d('2026-11-27');
    expect(rentSchedule(d('2026-11-01'), 5, today)).toEqual({ first: d('2026-11-05'), anchor: d('2026-11-05') });
    expect(rentSchedule(d('2026-11-10'), 5, today)).toEqual({ first: d('2026-12-05'), anchor: d('2026-12-05') });
    // Día 31 en noviembre (30 días): el primer cobro es el 30 y el ancla, el 31 de octubre (ya pasó).
    expect(rentSchedule(d('2026-11-01'), 31, today)).toEqual({ first: d('2026-11-30'), anchor: d('2026-10-31') });
    // Contrato futuro: el ancla no puede quedar después de hoy y antes del primer cobro.
    expect(rentSchedule(d('2027-04-01'), 31, today)).toEqual({ first: d('2027-04-30'), anchor: d('2027-04-30') });
    expect(rentGeneratedThrough(today, d('2026-11-05'))).toEqual(d('2026-11-26'));
    expect(rentGeneratedThrough(today, d('2027-01-05'))).toEqual(d('2027-01-04'));
  });
});
