import { classifyFrequency, detectRecurring, medianCents, monthsBefore, nextDate, normalizeDescription, templateKey, type DetectionRow } from './detection';

// Fase 12-3 — motor de detección de recurrentes (puro). Casos del plan.
const TODAY = '2026-12-05';
let seq = 0;
const row = (o: Partial<DetectionRow> & { date: string; amount: number }): DetectionRow => ({
  source: 'debit',
  id: `r${++seq}`,
  ownerId: 'acc1',
  direction: 'expense',
  amountCents: Math.round(o.amount * 100),
  description: 'Netflix',
  category: 'SUSCRIPCIONES',
  ...o,
});
const detect = (rows: DetectionRow[], templates = new Set<string>()) => detectRecurring(rows, templates, TODAY);

describe('normalizeDescription', () => {
  it('minúsculas, sin acentos, folios, referencias, fechas ni puntuación; espacios colapsados', () => {
    expect(normalizeDescription('NETFLIX.COM  Folio 88123')).toBe('netflix com');
    expect(normalizeDescription('Netflix.com folio A9912')).toBe('netflix com');
    expect(normalizeDescription('SPOTIFY*P2F3K9 ref:445566')).toBe('spotify');
    expect(normalizeDescription('Nómina 15/11/2026')).toBe('nomina');
    expect(normalizeDescription('Renta noviembre')).toBe('renta');
    expect(normalizeDescription('12345 #77')).toBe('');
  });
});

describe('frecuencia y montos', () => {
  it('semanal 5–9, quincenal 13–17, 15 y fin de mes, mensual 28–33; irregular → nada', () => {
    expect(classifyFrequency(['2026-11-01', '2026-11-08', '2026-11-14', '2026-11-22'])).toBe('weekly');
    expect(classifyFrequency(['2026-10-06', '2026-10-20', '2026-11-03', '2026-11-17'])).toBe('biweekly');
    expect(classifyFrequency(['2026-10-15', '2026-10-31', '2026-11-15', '2026-11-30'])).toBe('semimonthly');
    expect(classifyFrequency(['2026-09-05', '2026-10-05', '2026-11-04'])).toBe('monthly');
    expect(classifyFrequency(['2026-09-05', '2026-09-20', '2026-11-04'])).toBeNull();
  });
  it('mediana; meses atrás; próxima fecha hoy o después', () => {
    expect(medianCents([20000, 25000, 30000])).toBe(25000);
    expect(medianCents([100, 300])).toBe(200);
    expect(monthsBefore('2026-08-31', 6)).toBe('2026-02-28');
    expect(nextDate(['2026-10-31', '2026-11-30'], 'monthly', TODAY)).toBe('2026-12-30');
    expect(nextDate(['2026-11-15', '2026-11-30'], 'semimonthly', TODAY)).toBe('2026-12-15');
    expect(nextDate(['2026-11-15'], 'semimonthly', '2026-11-20')).toBe('2026-11-30');
    expect(nextDate(['2026-11-20', '2026-11-27'], 'weekly', TODAY)).toBe('2026-12-11');
  });
});

describe('detectRecurring (casos del plan)', () => {
  it('3 cargos mensuales de 219 con la misma descripción → sugerencia mensual de 219', () => {
    const s = detect([row({ date: '2026-09-10', amount: 219 }), row({ date: '2026-10-10', amount: 219 }), row({ date: '2026-11-10', amount: 219 })]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ frequency: 'monthly', amountCents: 21900, nextDate: '2026-12-10', direction: 'expense', descriptionNorm: 'netflix', category: 'SUSCRIPCIONES' });
    expect(s[0]!.occurrences.map((o) => o.date)).toEqual(['2026-11-10', '2026-10-10', '2026-09-10']);
    expect(s[0]!.fingerprint).toBe('netflix|debit:acc1|monthly');
  });

  it('solo 2 apariciones → nada', () => {
    expect(detect([row({ date: '2026-10-10', amount: 219 }), row({ date: '2026-11-10', amount: 219 })])).toEqual([]);
  });

  it('montos 200 / 250 / 300 → nada (fuera de ±10 % de la mediana); 210 / 219 / 229 → sí', () => {
    expect(detect([row({ date: '2026-09-10', amount: 200 }), row({ date: '2026-10-10', amount: 250 }), row({ date: '2026-11-10', amount: 300 })])).toEqual([]);
    expect(detect([row({ date: '2026-09-10', amount: 210 }), row({ date: '2026-10-10', amount: 219 }), row({ date: '2026-11-10', amount: 229 })])).toHaveLength(1);
  });

  it('intervalos irregulares → nada', () => {
    expect(detect([row({ date: '2026-08-10', amount: 219 }), row({ date: '2026-08-24', amount: 219 }), row({ date: '2026-11-10', amount: 219 })])).toEqual([]);
  });

  it('sueldo los días 15 y fin de mes → «15 y último» (ingreso)', () => {
    const pay = (date: string) => row({ date, amount: 15000, description: 'Nómina Empresa SA', direction: 'income', category: 'NOMINA' });
    const s = detect(['2026-09-15', '2026-09-30', '2026-10-15', '2026-10-30', '2026-11-13', '2026-11-30'].map(pay));
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ frequency: 'semimonthly', direction: 'income', amountCents: 1500000, nextDate: '2026-12-15', category: 'NOMINA' });
  });

  it('descripciones con folios distintos se agrupan', () => {
    const s = detect([
      row({ date: '2026-09-03', amount: 99, description: 'SPOTIFY*AB12 folio 1001' }),
      row({ date: '2026-10-03', amount: 99, description: 'Spotify*CD34 folio 2002' }),
      row({ date: '2026-11-03', amount: 99, description: 'SPOTIFY *EF56 FOLIO 3003' }),
    ]);
    expect(s.map((x) => [x.descriptionNorm, x.occurrences.length, x.description])).toEqual([['spotify', 3, 'SPOTIFY *EF56 FOLIO 3003']]);
  });

  it('ya existe como plantilla (descripción normalizada + cuenta) → nada; otra cuenta → sí', () => {
    const rows = [row({ date: '2026-09-10', amount: 219 }), row({ date: '2026-10-10', amount: 219 }), row({ date: '2026-11-10', amount: 219 })];
    expect(detect(rows, new Set([templateKey('debit', 'acc1', normalizeDescription('NETFLIX'))]))).toEqual([]);
    expect(detect(rows, new Set([templateKey('debit', 'otra', 'netflix')]))).toHaveLength(1);
  });

  it('mismo comercio en otra cuenta o tarjeta = otro grupo', () => {
    const s = detect([
      row({ date: '2026-09-10', amount: 219 }),
      row({ date: '2026-10-10', amount: 219, source: 'credit', ownerId: 'card1' }),
      row({ date: '2026-11-10', amount: 219 }),
    ]);
    expect(s).toEqual([]);
  });

  it('un cargo que dejó de ocurrir (última aparición hace más de dos periodos) → nada', () => {
    expect(detect([row({ date: '2026-07-10', amount: 219 }), row({ date: '2026-08-10', amount: 219 }), row({ date: '2026-09-10', amount: 219 })])).toEqual([]);
  });

  it('compra semanal con tarjeta → semanal, próxima fecha desde hoy', () => {
    const s = detect(['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28'].map((date) => row({ date, amount: 350, source: 'credit', ownerId: 'card1', description: 'Súper Colonia' })));
    expect(s[0]).toMatchObject({ frequency: 'weekly', source: 'credit', ownerId: 'card1', nextDate: '2026-12-05' });
  });
});
