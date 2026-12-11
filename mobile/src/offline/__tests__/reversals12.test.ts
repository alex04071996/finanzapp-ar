import { describe, expect, it } from 'vitest';
import { alertRefOf, routeForTarget } from '@/lib/notificationTargets';
import { reversalNote } from '@/components/offline/MovementRow';

// Fase 12-1 — en el teléfono: al tocar un aviso local se marca leída SU alerta (si el aviso la
// trae; los programados antes de la 1.21.0 no); los pagos anulados se ven marcados (se anulan
// solo en la web).

describe('aviso local → alerta que se marca leída', () => {
  it('lee la alerta del aviso; sin alerta o con forma inválida → nada', () => {
    const data = { target: { screen: 'dividend', id: 'b1:i1:2026-11', date: '2026-11-15' }, eventId: 'dividend:b1:i1:2026-11', alert: { type: 'dividend_due', reference_id: 'b1:i1:2026-11' } };
    expect(alertRefOf(data)).toEqual({ type: 'dividend_due', reference_id: 'b1:i1:2026-11' });
    expect(routeForTarget(data.target)).toBe('/recurring/dividend?key=b1%3Ai1%3A2026-11'); // sigue abriendo su destino
    expect(alertRefOf({ target: { screen: 'credit_card' } })).toBeNull(); // programado con la 1.20.0
    expect(alertRefOf({ alert: null })).toBeNull();
    expect(alertRefOf({ alert: { type: 'dividend_due', reference_id: '' } })).toBeNull();
    expect(alertRefOf(undefined)).toBeNull();
  });
});

describe('movimientos anulados (solo lectura en el teléfono)', () => {
  it('"Anulada" en la original y "Anulación" en la inversa; servidor < v1.25.0 sin marca', () => {
    expect(reversalNote({ reversal: { role: 'reversed', operation_id: 'op2', date: '2026-12-02' } })).toBe(' · Anulada');
    expect(reversalNote({ reversal: { role: 'reversal', operation_id: 'op1', date: '2026-12-02' } })).toBe(' · Anulación');
    expect(reversalNote({})).toBe('');
  });
});
