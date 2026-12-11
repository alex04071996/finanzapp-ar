import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '@finanzapp/contracts';
import { notificationTarget, relativeTime } from '@/lib/notifications';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
const api = vi.hoisted(() => ({
  unread: vi.fn(),
  markRead: vi.fn().mockResolvedValue({}),
  markAllRead: vi.fn().mockResolvedValue({ marked: 2 }),
}));
vi.mock('@/lib/api/endpoints', () => ({ notificationsApi: api }));
const { AlertsPanelContent } = await import('./AlertsButton');

const n = (over: Partial<Notification>): Notification => ({
  id: 'n1',
  type: 'credit_payment_reminder',
  title: 'Pago próximo',
  message: 'Tu pago de Banco Sur vence en 2 días',
  scheduled_for: '2026-11-23T14:00:00.000Z',
  sent_at: null,
  read_at: null,
  reference_id: 'card-1',
  reference_type: 'credit_card',
  created_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  ...over,
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderPanel = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AlertsPanelContent onNavigate={vi.fn()} />
    </QueryClientProvider>,
  );

describe('Alertas — panel desplegable (Fase 3c-4)', () => {
  it('destino: la tarjeta/cuenta referenciada o la sección', () => {
    expect(notificationTarget(n({}))).toEqual({ to: '/credit/$cardId', params: { cardId: 'card-1' } });
    expect(notificationTarget(n({ type: 'sub_account_created', reference_type: 'debit_account', reference_id: 'acc' }))).toEqual({
      to: '/debit/$accountId',
      params: { accountId: 'acc' },
    });
    expect(notificationTarget(n({ type: 'monthly_cut_reminder', reference_id: null, reference_type: null }))).toEqual({ to: '/period' });
    expect(relativeTime(new Date(Date.now() - 3 * 3_600_000).toISOString())).toBe('Hace 3 h');
  });

  it('marca una, marca todas y navega al destino marcándola como leída', async () => {
    api.unread.mockResolvedValue({ count: 2, notifications: [n({}), n({ id: 'n2', title: 'Corte', type: 'monthly_cut_reminder', reference_id: null, reference_type: null })] });
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByText('Pago próximo')).toBeTruthy();
    expect(screen.getByText(/2 sin leer/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Marcar como leída: Corte' }));
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith('n2'));

    await user.click(screen.getByRole('button', { name: 'Marcar todas como leídas' }));
    await waitFor(() => expect(api.markAllRead).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: /^Pago próximo/ }));
    expect(api.markRead).toHaveBeenCalledWith('n1');
    expect(navigate).toHaveBeenCalledWith({ to: '/credit/$cardId', params: { cardId: 'card-1' } });
  });

  it('vacío', async () => {
    api.unread.mockResolvedValue({ count: 0, notifications: [] });
    renderPanel();
    expect(await screen.findByText('No tienes alertas sin leer.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Marcar todas como leídas' })).toBeNull();
  });
});
