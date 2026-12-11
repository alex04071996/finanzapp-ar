import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveInstallmentPlan } from '@finanzapp/contracts';
import { CashbackStatus } from './CashbackPage';
import { InstallmentPlans } from './InstallmentPlans';
import {
  cashbackAdjustment,
  cashbackState,
  cutoffLabel,
  dueStatus,
  installmentLabel,
  nearCutoffAssignments,
  reconcilePreview,
  validateCard,
} from './logic';

const wrap = (ui: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

afterEach(() => cleanup());

describe('Crédito — lógica (Fase 3c-2)', () => {
  it('cashback: 3 estados + vacío (solo contra la deuda del ciclo anterior cerrado)', () => {
    expect(cashbackState(0, 500)).toBe('empty');
    expect(cashbackState(100, 0)).toBe('no_previous_debt');
    expect(cashbackState(600, 500)).toBe('exceeds_debt');
    expect(cashbackState(500, 500)).toBe('available'); // igual a la deuda: se puede
    expect(cashbackState(100, 500)).toBe('available');
  });

  it('"Cuota X de Y" = pagadas + 1 (como el móvil), sin pasarse del total', () => {
    expect(installmentLabel({ installments_paid: 0, total_installments: 6 })).toBe('Cuota 1 de 6');
    expect(installmentLabel({ installments_paid: 5, total_installments: 6 })).toBe('Cuota 6 de 6');
    expect(installmentLabel({ installments_paid: 6, total_installments: 6 })).toBe('Cuota 6 de 6');
  });

  it('vencimiento y corte: texto siempre, tono como refuerzo', () => {
    expect(dueStatus(-2)).toEqual({ tone: 'overdue', label: 'Venció hace 2 días' });
    expect(dueStatus(0)).toEqual({ tone: 'today', label: 'Vence hoy' });
    expect(dueStatus(1)).toEqual({ tone: 'soon', label: 'Vence en 1 día' });
    expect(dueStatus(7).tone).toBe('soon');
    expect(dueStatus(8)).toEqual({ tone: 'normal', label: 'Vence en 8 días' });
    expect(cutoffLabel(0)).toBe('Corte hoy');
    expect(cutoffLabel(24)).toBe('Corte en 24 días');
  });

  it('compras cerca del corte: por omisión se quedan en el ciclo anterior', () => {
    expect(nearCutoffAssignments([{ id: 'a' }, { id: 'b' }], { b: 'current' })).toEqual([
      { transaction_id: 'a', action: 'keep_previous' },
      { transaction_id: 'b', action: 'move_to_current' },
    ]);
  });

  it('tarjeta: validaciones de CreateCardDto (nombre ≤ 100, días 1–31, recordatorio 1|2|3)', () => {
    expect(validateCard({ name: ' Banco Sur ', cut_off_day: '12', payment_due_day: '2', reminder_days_before: 3 })).toEqual({
      ok: true,
      value: { name: 'Banco Sur', cut_off_day: 12, payment_due_day: 2, reminder_days_before: 3 },
    });
    const bad = validateCard({ name: 'x'.repeat(101), cut_off_day: '32', payment_due_day: '', reminder_days_before: 2 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['cut_off_day', 'name', 'payment_due_day']);
  });

  it('ajuste de cashback: diferencia con signo a centavos; inválido → null', () => {
    expect(cashbackAdjustment('486.84', 574.83)).toBe(-87.99);
    expect(cashbackAdjustment('600', 574.83)).toBe(25.17);
    expect(cashbackAdjustment('abc', 1)).toBeNull();
  });
});

describe('Conciliación con el banco — vista previa (Fase 3c-4)', () => {
  it('cargo cuando el banco dice más; abono repartido (anterior primero) cuando dice menos', () => {
    expect(reconcilePreview('764.87', 700, 400)).toEqual({ state: 'charge', diff: 64.87, amount: 64.87 });
    expect(reconcilePreview('300', 764.87, 400)).toEqual({ state: 'credit', diff: -464.87, amount: 464.87, toPrevious: 400, toCurrent: 64.87 });
    expect(reconcilePreview('600', 700, 0)).toEqual({ state: 'credit', diff: -100, amount: 100, toPrevious: 0, toCurrent: 100 });
    expect(reconcilePreview('1,000.00', 1000, 0)).toEqual({ state: 'equal' });
    expect(reconcilePreview('', 1, 0)).toMatchObject({ state: 'invalid' });
    expect(reconcilePreview('-1', 1, 0)).toMatchObject({ state: 'invalid' });
  });
});

describe('Crédito — pantallas', () => {
  it('cashback: texto de cada estado; "Redimir" solo cuando está disponible', async () => {
    const user = userEvent.setup();
    const onRedeem = vi.fn();
    const r = wrap(<CashbackStatus balance="100.00" previousDebt="500.00" archived={false} onAdjust={vi.fn()} onRedeem={onRedeem} />);
    expect(screen.getByText(/Puedes redimir \$100\.00/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Redimir $100.00' }));
    expect(onRedeem).toHaveBeenCalled();
    r.unmount();

    wrap(<CashbackStatus balance="100.00" previousDebt="0.00" archived={false} onAdjust={vi.fn()} onRedeem={vi.fn()} />);
    expect(screen.getByText(/Sin deuda pendiente del ciclo anterior/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Redimir/ })).toBeNull();
    cleanup();

    wrap(<CashbackStatus balance="600.00" previousDebt="500.00" archived={false} onAdjust={vi.fn()} onRedeem={vi.fn()} />);
    expect(screen.getByText(/supera la deuda del ciclo anterior \(\$500\.00\)/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Redimir/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ajustar al valor real' })).toBeTruthy();
    cleanup();

    // Archivada: solo lectura.
    wrap(<CashbackStatus balance="100.00" previousDebt="500.00" archived onAdjust={vi.fn()} onRedeem={vi.fn()} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('planes a meses: "Cuota X de Y", también si su ciclo origen ya cerró', () => {
    const plan = (over: Partial<ActiveInstallmentPlan>): ActiveInstallmentPlan => ({
      id: 'p', description: 'Laptop', amount: '12000.00', installment_amount: '1000.00', total_installments: 12,
      installments_remaining: 9, installments_paid: 3, cycle_id: 'viejo', ...over,
    });
    wrap(<InstallmentPlans currentCycleId="actual" plans={[plan({}), plan({ id: 'q', description: 'Tenis', installments_paid: 0, installments_remaining: 3, total_installments: 3, cycle_id: 'actual', installment_amount: '400.00', amount: '1200.00' })]} />);
    const items = within(screen.getByRole('list', { name: 'Planes a meses activos' })).getAllByRole('listitem');
    expect(items[0]!.textContent).toContain('Cuota 4 de 12 · de un ciclo anterior');
    expect(items[0]!.textContent).toContain('$1,000.00/mes');
    expect(items[1]!.textContent).toContain('Cuota 1 de 3');
    expect(items[1]!.textContent).not.toContain('ciclo anterior');
  });
});
