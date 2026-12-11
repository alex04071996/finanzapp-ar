import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MovementDto, SummarySeriesResponse } from '@finanzapp/contracts';
import { ReauthDialog } from '@/components/auth/ReauthDialog';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { requestReauth } from '@/lib/auth/reauth';
import { makeFormatters, MINUS } from '@/lib/format';
import { SeriesTable } from '@/features/resumen/AccountsChart';
import { DebitExpenseForm } from './forms';
import { MovementsTable } from './MovementsTable';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function wrap(ui: ReactNode, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const m = (over: Partial<MovementDto>): MovementDto => ({
  id: '1', operation_id: null, source: 'debit', kind: 'expense', flow: 'out', date: '2026-11-21', created_at: '2026-11-21T10:00:00Z',
  description: 'Súper Centro', account: { id: 'a', name: 'Banco Centro', type: 'debit_account', archived: false }, counterpart: null,
  amount: '727.02', signed_amount: '-727.02', category: null, categorizable: true, installment: null, cycle_id: null, legs: [],
  cashback: null, editable: true, lock_reason: null, paid_card: null, recurring: null, ...over,
});

describe('tabla de Movimientos (Fase 3c-1)', () => {
  const items = [
    m({}),
    m({
      id: '2', operation_id: 'op', description: 'Retiro grande', amount: '1000.00', signed_amount: '-1000.00',
      account: { id: 'mp', name: 'Banco Norte', type: 'debit_account', archived: false },
      legs: [
        { account: { id: 's', name: 'Banco Norte — Excedente' }, flow: 'out', amount: '456.81' },
        { account: { id: 'mp', name: 'Banco Norte' }, flow: 'out', amount: '543.19' },
      ],
    }),
    m({
      id: '3', kind: 'transfer', categorizable: false, description: 'Transferencia a Banco Centro', amount: '500.00', signed_amount: null,
      account: { id: 'st', name: 'Banco Sur', type: 'debit_account', archived: true }, counterpart: { id: 'a', name: 'Banco Centro' },
    }),
  ];

  it('operación con partes = UNA fila expandible; traspaso sin signo y con origen → destino; archivada marcada', async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    const onOpen = vi.fn();
    wrap(<MovementsTable items={items} sort="date_desc" onSort={onSort} onOpen={onOpen} />);

    expect(screen.getAllByRole('row')).toHaveLength(1 + 3); // encabezado + 3 movimientos
    const expand = screen.getByRole('button', { name: /ver las 2 partes/i });
    expect(expand.getAttribute('aria-expanded')).toBe('false');
    await user.click(expand);
    // El MISMO botón (no se vuelve a montar): conserva el foco del teclado.
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(expand);
    const parts = screen.getByRole('list', { name: 'Partes de Retiro grande' });
    expect(within(parts).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Sale de Banco Norte — Excedente$456.81',
      'Sale de Banco Norte$543.19',
    ]);

    const transferRow = screen.getByText('Transferencia a Banco Centro').closest('tr')!;
    expect(transferRow.textContent).toContain('Banco Sur (archivada) → Banco Centro');
    expect(transferRow.textContent).toContain('$500.00');
    expect(transferRow.textContent).not.toContain(`${MINUS}$500.00`);
    expect(transferRow.textContent).not.toContain('+$500.00');

    // Orden por servidor: el encabezado activo expone aria-sort y alterna.
    const fecha = screen.getByRole('columnheader', { name: /fecha/i });
    expect(fecha.getAttribute('aria-sort')).toBe('descending');
    const sortBtn = within(fecha).getByRole('button');
    await user.click(sortBtn);
    expect(onSort).toHaveBeenCalledWith('date_asc');
    expect(document.activeElement).toBe(sortBtn);
    await user.click(within(screen.getByRole('columnheader', { name: /monto/i })).getByRole('button'));
    expect(onSort).toHaveBeenCalledWith('amount_desc');

    await user.click(screen.getByRole('button', { name: /súper centro, ver detalle/i }));
    expect(onOpen).toHaveBeenCalledWith(items[0]);
  });
});

describe('"Ver como tabla" de la gráfica de saldos', () => {
  it('mismas cifras que la serie, del más reciente al más antiguo, sin días futuros; sin dato → —', () => {
    const data: SummarySeriesResponse = {
      range: '1m', from: '2026-11-01', to: '2026-11-30', today: '2026-11-02',
      dates: ['2026-11-01', '2026-11-02', '2026-11-03'], sources: ['auto', 'live', null],
      accounts: [
        { account_id: 'a', name: 'Banco Centro', deleted: false, archived: false, values: ['100.00', '150.50', null] },
        { account_id: 'b', name: 'Banco Sur', deleted: false, archived: true, values: [null, '20.00', null] },
      ],
      totals: { debit: ['100.00', '170.50', null], credit_debt: [null, null, null], net_position: [null, null, null], debit_expenses: [null, null, null] },
    };
    render(<SeriesTable data={data} fmt={makeFormatters()} />);
    const rows = screen.getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows).toEqual(['2 nov (hoy)$150.50$20.00$170.50', '1 nov$100.00—$100.00']);
    expect(screen.getByRole('columnheader', { name: 'Banco Sur (archivada)' })).toBeTruthy();
  });
});

describe('formulario + confirmación de contraseña (sin perder lo escrito)', () => {
  it('guardar → 403 REAUTH_REQUIRED → modal → confirmar → se reintenta el MISMO cuerpo', async () => {
    let unlocked = false;
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit = {}) => {
        if (url.startsWith('/api/debit/accounts')) {
          return Promise.resolve(
            json(200, [{ id: 'acc-1', name: 'Banco Centro', is_sub_account: false, archived_at: null, total_balance: '100.00' }]),
          );
        }
        if (url === '/api/auth/reauth') {
          unlocked = true;
          return Promise.resolve(json(200, { reauthenticated: true }));
        }
        if (url === '/api/debit/transactions' && init.method === 'POST') {
          posts.push(init.body as string);
          return Promise.resolve(
            unlocked ? json(201, { id: 'tx' }) : json(403, { statusCode: 403, code: 'REAUTH_REQUIRED', message: 'Confirma' }),
          );
        }
        return Promise.resolve(json(200, {}));
      }),
    );
    setAccessToken('t');
    configureClient({ onSessionExpired: vi.fn(), requestReauth });
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    wrap(
      <>
        <DebitExpenseForm defaultAccountId="acc-1" onSuccess={onSuccess} />
        <ReauthDialog />
      </>,
    );

    await user.type(screen.getByLabelText('Monto'), '250.5');
    await user.type(screen.getByLabelText('Descripción'), 'Farmacia');
    await user.click(screen.getByRole('button', { name: 'Registrar gasto' }));

    // El modal se abre ENCIMA; el formulario sigue montado con lo escrito.
    await user.type(await screen.findByLabelText('Contraseña'), 'buena');
    expect((screen.getByLabelText('Descripción') as HTMLInputElement).value).toBe('Farmacia');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledWith('Gasto registrado'));
    expect(posts).toHaveLength(2);
    expect(posts[1]).toBe(posts[0]);
    expect(JSON.parse(posts[0]!)).toMatchObject({ account_id: 'acc-1', type: 'expense', amount: 250.5, description: 'Farmacia' });
  });
});
