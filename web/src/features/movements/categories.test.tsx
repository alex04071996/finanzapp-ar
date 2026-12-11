import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CategorizeMovementsResponse, MovementDto } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { MovementsTable, rowKey, type TableSelection } from './MovementsTable';
import { CategorizeDialog, previewText } from './CategorizeDialog';
import { CategoryPicker } from './CategoryPicker';

// Fase 7a-1 — selección múltiple, "Asignar categoría" y cambio individual.

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function wrap(ui: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// jsdom no implementa la captura de puntero ni scrollIntoView que usa el Select de Radix.
beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});

const m = (over: Partial<MovementDto>): MovementDto => ({
  id: '1', operation_id: null, source: 'debit', kind: 'expense', flow: 'out', date: '2026-11-21', created_at: '2026-11-21T10:00:00Z',
  description: 'Súper Centro', account: { id: 'a', name: 'Banco Centro', type: 'debit_account', archived: false }, counterpart: null,
  amount: '727.02', signed_amount: '-727.02', category: null, categorizable: true, installment: null, cycle_id: null, legs: [],
  cashback: null, editable: true, lock_reason: null, paid_card: null, recurring: null, ...over,
});

const resp = (over: Partial<CategorizeMovementsResponse>): CategorizeMovementsResponse => ({
  dry_run: true, matched: 0, updated: 0, skipped: [], skipped_by_reason: { wrong_kind: 0, not_categorizable: 0, not_found: 0 }, ...over,
});

describe('selección múltiple en la tabla', () => {
  function Harness({ items }: { items: MovementDto[] }) {
    const [keys, setKeys] = useState(new Set<string>());
    const selection: TableSelection = {
      keys,
      toggle: (x, on) => setKeys((p) => { const n = new Set(p); if (on) n.add(rowKey(x)); else n.delete(rowKey(x)); return n; }),
      toggleAll: (list, on) => setKeys((p) => { const n = new Set(p); list.forEach((x) => (on ? n.add(rowKey(x)) : n.delete(rowKey(x)))); return n; }),
    };
    return (
      <>
        <MovementsTable items={items} sort="date_desc" onSort={() => {}} onOpen={() => {}} selection={selection} />
        <output>{[...keys].join(',')}</output>
      </>
    );
  }

  it('casillas solo en gastos/depósitos; "todos" marca solo esos; chip con la categoría o "Sin categoría"', async () => {
    const user = userEvent.setup();
    const items = [
      m({ category: 'SUPERMERCADO' }),
      m({ id: '2', kind: 'income', flow: 'in', description: 'Sueldo', category: null }),
      m({ id: '3', kind: 'transfer', categorizable: false, description: 'Traspaso' }),
      m({ id: '4', kind: 'interest', categorizable: false, category: 'RENDIMIENTOS', description: 'Interés', editable: false }),
    ];
    wrap(<Harness items={items} />);
    expect(screen.getByRole('checkbox', { name: 'Seleccionar Súper Centro' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Seleccionar Sueldo' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Seleccionar Traspaso' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Seleccionar Interés' })).toBeNull();
    expect(screen.getByText('Supermercado')).toBeTruthy();
    expect(screen.getByText('Sin categoría')).toBeTruthy();
    expect(screen.getByText('Rendimientos')).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: /seleccionar todos/i }));
    expect(screen.getByRole('status').textContent).toBe('debit-1,debit-2');
    await user.click(screen.getByRole('checkbox', { name: 'Seleccionar Súper Centro' }));
    expect(screen.getByRole('status').textContent).toBe('debit-2');
  });
});

describe('Asignar categoría (clasificación masiva)', () => {
  it('texto del conteo con lo que se omite', () => {
    expect(previewText(resp({ updated: 3, skipped_by_reason: { wrong_kind: 2, not_categorizable: 1, not_found: 0 } }), 'VIAJES')).toBe(
      'Se asignará «Viajes» a 3 movimientos. Se omiten: 2 son de otro tipo (gasto ↔ depósito); 1 no lleva categoría (traspasos, pagos, rendimientos o ajustes).',
    );
    expect(previewText(resp({ updated: 1 }), 'NOMINA')).toBe('Se asignará «Nómina» a 1 movimiento.');
  });

  it('"todo lo filtrado": cuenta con dry_run y luego aplica con el filtro (sin el orden)', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit = {}) => {
        if (url === '/api/movements/categorize') {
          const b = JSON.parse(init.body as string) as Record<string, unknown>;
          bodies.push(b);
          return Promise.resolve(json(200, resp({ dry_run: Boolean(b.dry_run), updated: 4, skipped_by_reason: { wrong_kind: 1, not_categorizable: 0, not_found: 0 } })));
        }
        return Promise.resolve(json(200, {}));
      }),
    );
    setAccessToken('t');
    configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
    const user = userEvent.setup();
    const onDone = vi.fn();
    wrap(
      <CategorizeDialog
        open
        onOpenChange={() => {}}
        selected={[]}
        filter={{ uncategorized: true, from: '2026-11-01', sort: 'amount_desc' }}
        onDone={onDone}
      />,
    );
    // Sin selección: el alcance "seleccionados" no se puede elegir.
    expect((screen.getByRole('radio', { name: /los seleccionados/i }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('radio', { name: /todo lo filtrado/i }) as HTMLInputElement).checked).toBe(true);
    // Sin categoría elegida, "Asignar" no hace nada.
    await user.click(screen.getByRole('button', { name: 'Asignar' }));
    expect(bodies).toHaveLength(0);

    await user.click(screen.getByRole('combobox', { name: 'Categoría' }));
    await user.click(await screen.findByRole('option', { name: 'Viajes' }));
    await screen.findByText(/Se asignará «Viajes» a 4 movimientos/);
    expect(bodies[0]).toEqual({ category: 'VIAJES', filter: { uncategorized: true, from: '2026-11-01' }, dry_run: true });

    await user.click(screen.getByRole('button', { name: 'Asignar' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Categoría «Viajes» asignada a 4 movimientos.'));
    expect(bodies[1]).toEqual({ category: 'VIAJES', filter: { uncategorized: true, from: '2026-11-01' }, dry_run: false });
  });
});

describe('categoría individual desde el detalle', () => {
  it('movimiento BLOQUEADO: se puede cambiar solo la categoría (PATCH /movements/:source/:id/category)', async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit = {}) => {
        calls.push({ url, method: init.method, body: init.body as string });
        return Promise.resolve(json(200, { source: 'debit', id: '9', category: 'NOMINA', rows_updated: 2 }));
      }),
    );
    setAccessToken('t');
    configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
    const user = userEvent.setup();
    wrap(<CategoryPicker m={m({ id: '9', kind: 'income', flow: 'in', editable: false, lock_reason: 'Pertenece a un periodo mensual cerrado' })} />);
    expect(screen.getByText(/aunque el movimiento esté bloqueado/)).toBeTruthy();
    await user.click(screen.getByRole('combobox', { name: 'Categoría' }));
    // Depósito: solo categorías de ingreso.
    expect(screen.queryByRole('option', { name: 'Supermercado' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Nómina' }));
    await screen.findByText('Categoría guardada.');
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toBe('/api/movements/debit/9/category');
    expect(JSON.parse(patch.body!)).toEqual({ category: 'NOMINA' });
  });
});
