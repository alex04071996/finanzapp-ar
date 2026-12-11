import { dateStr } from '../common/serialize';
import { parseCivilDateOnly } from '../common/timezone';
import { datesBetween, isRuleDate, nextDates, type Rule } from './recurrence';

const D = (s: string) => parseCivilDateOnly(s);
const S = (ds: Date[]) => ds.map(dateStr);
const rule = (over: Partial<Rule>): Rule => ({
  frequency: 'monthly', intervalMonths: null, startDate: D('2026-01-31'), endType: 'none', endDate: null, maxOccurrences: null, ...over,
});

describe('recurrencia — fechas (Fase 8a-1)', () => {
  it('mensual el 31: en meses cortos cae en el último día (y vuelve al 31)', () => {
    expect(S(nextDates(rule({}), D('2026-01-01'), 5))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(S(nextDates(rule({ startDate: D('2027-12-31') }), D('2028-01-01'), 2))).toEqual(['2028-01-31', '2028-02-29']);
  });

  it('bimestral y cada N meses desde el día del inicio', () => {
    expect(S(nextDates(rule({ frequency: 'bimonthly', startDate: D('2026-01-31') }), D('2026-01-01'), 4))).toEqual([
      '2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31',
    ]);
    expect(S(nextDates(rule({ frequency: 'bimonthly', startDate: D('2025-12-30') }), D('2026-01-01'), 2))).toEqual(['2026-02-28', '2026-04-30']);
    expect(S(nextDates(rule({ frequency: 'every_n_months', intervalMonths: 3, startDate: D('2026-11-15') }), D('2026-11-01'), 3))).toEqual([
      '2026-11-15', '2027-02-15', '2027-05-15',
    ]);
  });

  it('quincenal: día 15 y último día del mes, desde el inicio', () => {
    expect(S(nextDates(rule({ frequency: 'semimonthly', startDate: D('2026-01-20') }), D('2026-01-01'), 5))).toEqual([
      '2026-01-31', '2026-02-15', '2026-02-28', '2026-03-15', '2026-03-31',
    ]);
  });

  it('semanal y cada 2 semanas (cruza meses y años)', () => {
    expect(S(nextDates(rule({ frequency: 'biweekly', startDate: D('2026-12-18') }), D('2026-12-01'), 3))).toEqual([
      '2026-12-18', '2027-01-01', '2027-01-15',
    ]);
    expect(S(datesBetween(rule({ frequency: 'weekly', startDate: D('2026-11-02') }), D('2026-11-10'), D('2026-11-30')))).toEqual([
      '2026-11-16', '2026-11-23', '2026-11-30',
    ]);
  });

  it('anual con 29 de febrero → 28 en años no bisiestos', () => {
    expect(S(nextDates(rule({ frequency: 'yearly', startDate: D('2028-02-29') }), D('2028-01-01'), 3))).toEqual([
      '2028-02-29', '2029-02-28', '2030-02-28',
    ]);
  });

  it('fin por repeticiones (desde el inicio teórico) y por fecha (inclusive)', () => {
    const count = rule({ frequency: 'monthly', startDate: D('2026-01-10'), endType: 'count', maxOccurrences: 3 });
    expect(S(nextDates(count, D('2026-01-01'), 10))).toEqual(['2026-01-10', '2026-02-10', '2026-03-10']);
    expect(S(nextDates(count, D('2026-02-11'), 10))).toEqual(['2026-03-10']); // las previas cuentan aunque no se vean
    const byDate = rule({ frequency: 'weekly', startDate: D('2026-11-02'), endType: 'date', endDate: D('2026-11-16') });
    expect(S(nextDates(byDate, D('2026-11-01'), 10))).toEqual(['2026-11-02', '2026-11-09', '2026-11-16']);
    expect(isRuleDate(byDate, D('2026-11-09'))).toBe(true);
    expect(isRuleDate(byDate, D('2026-11-10'))).toBe(false);
    expect(isRuleDate(byDate, D('2026-11-23'))).toBe(false);
  });
});
