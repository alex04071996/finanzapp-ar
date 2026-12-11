import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InvestmentConfig } from '@finanzapp/contracts';
import { AccountFormDialog, ArchiveAccountDialog } from './AccountDialogs';
import {
  accountFormFrom,
  capError,
  investmentLine,
  parseRate,
  rateError,
  statementRange,
  validateAccountCreate,
  validateAccountEdit,
  validateSubConfig,
} from './logic';

// jsdom no trae ResizeObserver (lo usa el Switch de Radix).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const wrap = (ui: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

afterEach(() => cleanup());

const cfg: InvestmentConfig = { annual_rate: '10.0000', payment_frequency: 'daily', weekdays_only: false, cap_amount: '25000.00' };
const inv = { id: 'a', name: 'Tarjeta Verde', type: 'investment' as const, investment_config: cfg };

describe('Débito — lógica (Fase 3c-3)', () => {
  it('tasa: hasta 4 decimales, entre 0.01 y 99.9999 (Decimal(6,4)); acepta "%"', () => {
    expect(parseRate('10.25')).toBe(10.25);
    expect(parseRate(' 9.5 % ')).toBe(9.5);
    expect(parseRate('1.23456')).toBeNull();
    expect(rateError('')).toMatch(/obligatoria/);
    expect(rateError('0')).toMatch(/entre/);
    expect(rateError('100')).toMatch(/entre/);
    expect(rateError('99.9999')).toBeUndefined();
  });

  it('tope: opcional; si se escribe, > 0 con 2 decimales', () => {
    expect(capError('')).toBeUndefined();
    expect(capError('0')).toMatch(/mayor a 0/);
    expect(capError('1,000.50')).toBeUndefined();
    expect(capError('10.123')).toMatch(/2 decimales/);
  });

  it('crear: efectivo sin configuración; inversión exige tasa y frecuencia; saldo inicial 0 no se envía', () => {
    const cash = validateAccountCreate({ ...accountFormFrom(), name: ' Monedero ', initial_balance: '0' });
    expect(cash).toEqual({ ok: true, value: { name: 'Monedero', type: 'cash' } });
    const bad = validateAccountCreate({ ...accountFormFrom(), name: 'Tarjeta Verde', type: 'investment' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['annual_rate', 'payment_frequency']);
    const ok = validateAccountCreate({
      ...accountFormFrom(),
      name: 'Tarjeta Verde',
      type: 'investment',
      initial_balance: '1500',
      annual_rate: '14.5',
      payment_frequency: 'daily',
      weekdays_only: true,
      cap_amount: '25000',
    });
    expect(ok).toEqual({
      ok: true,
      value: {
        name: 'Tarjeta Verde',
        type: 'investment',
        initial_balance: 1500,
        investment_config: { annual_rate: 14.5, payment_frequency: 'daily', weekdays_only: true, cap_amount: 25000 },
      },
    });
  });

  it('editar: solo lo que cambió; tope vacío = quitar el tope (null); sin cambios = body vacío', () => {
    const s = accountFormFrom(inv);
    expect(validateAccountEdit(s, inv)).toEqual({ ok: true, value: {} });
    expect(validateAccountEdit({ ...s, cap_amount: '' }, inv)).toEqual({ ok: true, value: { investment_config: { cap_amount: null } } });
    expect(validateAccountEdit({ ...s, name: 'Tarjeta Verde ahorro', annual_rate: '11', weekdays_only: true }, inv)).toEqual({
      ok: true,
      value: { name: 'Tarjeta Verde ahorro', investment_config: { annual_rate: 11, weekdays_only: true } },
    });
    // El tipo no se cambia: una cuenta de efectivo nunca envía configuración.
    const cash = { id: 'c', name: 'Monedero', type: 'cash' as const, investment_config: null };
    expect(validateAccountEdit({ ...accountFormFrom(cash), type: 'investment', annual_rate: '5' }, cash)).toEqual({ ok: true, value: {} });
  });

  it('excedente: tasa y frecuencia obligatorias', () => {
    expect(validateSubConfig({ annual_rate: '', payment_frequency: '', weekdays_only: false }).ok).toBe(false);
    expect(validateSubConfig({ annual_rate: '8', payment_frequency: 'monthly', weekdays_only: false })).toEqual({
      ok: true,
      value: { annual_rate: 8, payment_frequency: 'monthly', weekdays_only: false },
    });
  });

  it('texto de inversión', () => {
    expect(investmentLine({ ...cfg, weekdays_only: true })).toBe('10 % anual · Diaria · solo días hábiles');
  });

  it('periodo del estado de cuenta: este mes hasta hoy, mes anterior completo, recorte a hoy y errores', () => {
    const today = '2026-11-23';
    expect(statementRange('this_month', today)).toEqual({ ok: true, value: { from: '2026-11-01', to: '2026-11-23' } });
    expect(statementRange('prev_month', '2026-01-10')).toEqual({ ok: true, value: { from: '2025-12-01', to: '2025-12-31' } });
    expect(statementRange('month', today, { month: '02', year: '2026' })).toEqual({ ok: true, value: { from: '2026-02-01', to: '2026-02-28' } });
    expect(statementRange('month', today, { month: '11', year: '2026' })).toEqual({ ok: true, value: { from: '2026-11-01', to: '2026-11-23' } });
    expect(statementRange('month', today, { month: '12', year: '2026' })).toMatchObject({ ok: false });
    expect(statementRange('custom', today, { from: '2026-11-10', to: '2026-11-01' })).toMatchObject({ ok: false });
    expect(statementRange('custom', today, { from: '2026-10-15', to: '2026-12-31' })).toEqual({ ok: true, value: { from: '2026-10-15', to: '2026-11-23' } });
  });
});

describe('Débito — pantallas', () => {
  it('nueva cuenta: la sección aparece al elegir "Ahorro con rendimiento" (Fase 10b: solo la etiqueta) y valida antes de enviar', async () => {
    const user = userEvent.setup();
    wrap(<AccountFormDialog open onOpenChange={vi.fn()} />);
    expect(screen.queryByText('Ahorro con rendimiento', { selector: 'legend' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Ahorro con rendimiento' }));
    expect(screen.getByText('Ahorro con rendimiento', { selector: 'legend' })).toBeTruthy();
    expect(screen.getByText(/solo afecta depósitos futuros/)).toBeTruthy();
    await user.type(screen.getByLabelText('Nombre'), 'Tarjeta Verde');
    await user.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    expect(screen.getByText('La tasa anual es obligatoria')).toBeTruthy();
    expect(screen.getByText('Elige la frecuencia de pago')).toBeTruthy();
  });

  it('editar: el tipo se muestra fijo y los valores vienen precargados', () => {
    wrap(<AccountFormDialog open onOpenChange={vi.fn()} account={inv} />);
    expect(screen.queryByRole('radio', { name: 'Ahorro con rendimiento' })).toBeNull();
    expect((screen.getByLabelText('Tasa anual') as HTMLInputElement).value).toBe('10');
    expect((screen.getByLabelText('Tope (opcional)') as HTMLInputElement).value).toBe('25000');
  });

  it('archivar con saldo: explica por qué no se puede y no ofrece el botón', () => {
    wrap(
      <ArchiveAccountDialog
        account={{ id: 'a', name: 'Tarjeta Verde', can_archive: false, total_balance: '10.00' }}
        open
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByText(/Solo se puede archivar con saldo en 0/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Archivar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Entendido' })).toBeTruthy();
  });
});
