// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { LoanGiven } from '@finanzapp/contracts';
import { render } from '@/test/render';
import { GivenRow, givenProgress, givenSummary } from '@/components/loans/LoanRows';
import { loanNotes } from '@/lib/loanNotes';

// Fase 9-2 — otorgados en el móvil (solo lectura): fila con avance y estado en
// texto; "Por cobrar" aparte de la posición neta.

const G = (over: Partial<LoanGiven> = {}): LoanGiven => ({
  id: 'g1', borrower: 'Primo Luis', principal: '5000.00', date: '2026-10-05', account: { id: 'a1', name: 'Nómina', archived: false }, note: null,
  status: 'active', collected: '1500.00', outstanding: '3500.00', written_off: null, collected_at: null, cancelled_at: null, created_at: '',
  collections: [], ...over,
});

describe('préstamos otorgados (solo lectura)', () => {
  it('fila activa con lo que te deben; cobrado y cancelado con su texto', async () => {
    const r = await render(createElement(GivenRow, { g: G() }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Primo Luis');
    expect(r.text()).toContain('Por cobrar');
    expect(r.text()).toContain('Te deben $3,500.00 de $5,000.00');
    await r.unmount();
    expect(givenProgress(G())).toBe(30);
    expect(givenSummary(G({ status: 'collected', outstanding: '0.00', collected: '5000.00' }))).toBe('✓ Cobrado · $5,000.00');
    expect(givenSummary(G({ status: 'cancelled', outstanding: '0.00', written_off: '3500.00' }))).toBe('Cancelado · no recuperado $3,500.00');
  });

  it('"Por cobrar" y préstamos pendientes van aparte de la posición neta', () => {
    expect(loanNotes('6818.34', '3500.00')).toBe('Préstamos: $6,818.34 pendientes · Por cobrar: $3,500.00');
    expect(loanNotes('0.00', '3500.00')).toBe('Por cobrar: $3,500.00');
    expect(loanNotes(undefined, '0.00')).toBeNull();
  });
});
