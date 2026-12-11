import { describe, expect, it } from 'vitest';
import { KIND_LABELS } from '@/lib/labels';
import { hasActiveFilters, monthYears, parseMovementsSearch, rangeDates, toMovementsFilter } from './search';

const ACC = '0f19a5ab-7682-436e-852c-ffd0a8f7e608';
const CARD = '54f283ab-e12e-4c76-ba6b-4fce07f2fd63';

describe('filtros de Movimientos en la URL (Fase 3c-1)', () => {
  it('valores por omisión no se escriben; basura de la URL se descarta', () => {
    expect(parseMovementsSearch({})).toEqual({});
    expect(parseMovementsSearch({ range: 'this_month', sort: 'date_desc' })).toEqual({});
    expect(
      parseMovementsSearch({ range: 'nope', sort: 'x', source: 'cash', kind: ['expense', 'hack', 'expense'], category: 'VIAJES,FOO', q: '  renta ', account: 'no-uuid' }),
    ).toEqual({ kind: ['expense'], category: ['VIAJES'], q: 'renta' });
  });

  it('"Elegir mes" exige YYYY-MM válido; "Personalizado" ordena desde ≤ hasta', () => {
    expect(parseMovementsSearch({ range: 'month', month: '2026-10' })).toEqual({ range: 'month', month: '2026-10' });
    expect(parseMovementsSearch({ range: 'month', month: '2026-13' })).toEqual({});
    expect(parseMovementsSearch({ range: 'custom', from: '2026-11-30', to: '2026-11-01' })).toEqual({
      range: 'custom', from: '2026-11-01', to: '2026-11-30',
    });
    expect(parseMovementsSearch({ range: 'custom', from: '2026-02-31' })).toEqual({ range: 'custom' }); // no existe
  });

  it('cuenta y tarjeta son excluyentes; la categoría también aplica a débito (Fase 7a-1)', () => {
    expect(parseMovementsSearch({ account: ACC, card: CARD })).toEqual({ account: ACC });
    expect(parseMovementsSearch({ source: 'credit', account: ACC, card: CARD })).toEqual({ source: 'credit', card: CARD });
    expect(parseMovementsSearch({ source: 'debit', category: ['VIAJES', 'NOMINA', 'X'] })).toEqual({ source: 'debit', category: ['VIAJES', 'NOMINA'] });
  });

  it('"Sin categoría" (category=NONE) → uncategorized=true, combinable con categorías', () => {
    const s = parseMovementsSearch({ range: 'all', category: 'NONE,RENDIMIENTOS' });
    expect(s.category).toEqual(['NONE', 'RENDIMIENTOS']);
    expect(toMovementsFilter(s, '2026-11-25')).toEqual({ category: ['RENDIMIENTOS'], uncategorized: true });
    expect(toMovementsFilter(parseMovementsSearch({ range: 'all', category: 'NONE' }), '2026-11-25')).toEqual({ uncategorized: true });
  });

  it('atajos de fecha relativos a hoy (incluye cambio de año)', () => {
    expect(rangeDates({}, '2026-11-23')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(rangeDates({ range: 'prev_month' }, '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(rangeDates({ range: 'last_3_months' }, '2026-02-10')).toEqual({ from: '2025-12-01', to: '2026-02-28' });
    expect(rangeDates({ range: 'month', month: '2024-02' }, '2026-11-23')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(rangeDates({ range: 'all' }, '2026-11-23')).toEqual({});
  });

  it('estado → filtro del API (el mismo para el feed y la exportación)', () => {
    expect(toMovementsFilter({ account: ACC, kind: ['expense'], q: 'tienda esquina', sort: 'amount_desc' }, '2026-11-23')).toEqual({
      from: '2026-11-01', to: '2026-11-30', source: 'debit', account_id: ACC, kind: ['expense'], q: 'tienda esquina', sort: 'amount_desc',
    });
    // Tarjeta: compras + pagos ligados (débito) → sin forzar origen (Fase 3c-2).
    expect(toMovementsFilter({ range: 'all', card: CARD }, '2026-11-23')).toEqual({ card_id: CARD });
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ sort: 'amount_asc' })).toBe(false);
    expect(hasActiveFilters({ q: 'x' })).toBe(true);
    expect(monthYears('2026-11-23')).toEqual([2026, 2025, 2024, 2023, 2022, 2021]);
  });
  // Fase 12-2 — cada opción del filtro «Tipo» (las claves de KIND_LABELS = MovementKind del
  // contrato) sobrevive a validateSearch y llega tal cual al filtro del API; la prueba del API
  // (kind-filter.db.spec.ts) recorre la misma lista y verifica que la acepta y filtra bien.
  it.each(Object.keys(KIND_LABELS))('la opción «Tipo» %s llega al API', (kind) => {
    const s = parseMovementsSearch({ range: 'all', kind });
    expect(s.kind).toEqual([kind]);
    expect(toMovementsFilter(s, '2026-12-03')).toEqual({ kind: [kind] });
  });

  it('Inmueble y Bolsa se combinan (antes el API los rechazaba con 400)', () => {
    expect(toMovementsFilter(parseMovementsSearch({ range: 'all', kind: 'property,broker' }), '2026-12-03')).toEqual({ kind: ['property', 'broker'] });
    expect(Object.keys(KIND_LABELS)).toHaveLength(11);
  });
});
