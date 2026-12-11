// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreditAdjustment, CreditCard, CreditCycleWithBalance, CreditTransaction } from '@finanzapp/contracts';
import { flush, render } from '@/test/render';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — el APK 1.7.0/1.8.0 se cerraba al abrir el detalle de una tarjeta:
// "Rendered more hooks than during the previous render" (logcat del 2026-11-26,
// CardDetailScreen → updateRef). El primer render (sin caché) salía por el
// spinner antes de un useRef/useEffect; al llegar los datos había 2 hooks más.
// Esta prueba monta la pantalla REAL: primero cargando, luego con datos.
// ─────────────────────────────────────────────────────────────────────────

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const api = vi.hoisted(() => ({
  getCard: vi.fn(),
  getCurrentCycle: vi.fn(),
  getAdjustments: vi.fn(),
  offline: false,
}));

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ cardId: 'c1' }),
  useRouter: () => ({ push: vi.fn(), setParams: vi.fn(), replace: vi.fn() }),
}));
vi.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock('nativewind', () => ({ useColorScheme: () => ({ colorScheme: 'light', setColorScheme: () => {} }) }));
vi.mock('@/hooks/useHeaderStyles', () => ({ useHeaderStyles: () => ({}) }));
vi.mock('@/api/endpoints/credit', () => ({
  creditApi: {
    getCard: api.getCard,
    getCurrentCycle: api.getCurrentCycle,
    getAdjustments: api.getAdjustments,
    deleteTransaction: vi.fn(),
    resolveNearCutoff: vi.fn(),
  },
}));
vi.mock('@/api/endpoints/debit', () => ({ debitApi: { getAccounts: vi.fn(async () => []) } }));
vi.mock('@/offline/runtime', () => ({
  useOfflineData: () => ({ offline: api.offline, bundle: null, updatedAt: null }),
  usePendings: () => ({ all: [], active: [], review: [] }),
  newIdempotencyKey: () => 'k',
  enqueueRegistration: vi.fn(),
  replaceRegistration: vi.fn(),
  submitRegistration: vi.fn(),
  discardRegistration: vi.fn(),
}));
vi.mock('@/offline/usePendingDraft', () => ({ usePendingDraft: () => null, draftStr: () => '' }));
vi.mock('@/components/offline/SyncIndicator', () => ({ SyncIndicator: () => null }));
vi.mock('@/components/offline/OfflineNotices', () => ({ OfflineBanner: () => null, RequiresConnection: () => null }));
vi.mock('@/components/offline/DraftBanner', () => ({ DraftBanner: () => null }));
vi.mock('@/components/errors/ScreenErrorBoundary', () => ({ ErrorBoundary: () => null }));

const card = { id: 'c1', name: 'Banco Sur', cashback_balance: '0.00' } as unknown as CreditCard;
const tx = (over: Partial<CreditTransaction>): CreditTransaction =>
  ({
    id: 't1', card_id: 'c1', cycle_id: 'cy1', description: 'Compra', amount: '100.00', transaction_date: '2026-11-20',
    category: null, is_installment: false, total_installments: null, installments_remaining: null, has_cashback: false,
    cashback_percentage: null, ...over,
  }) as unknown as CreditTransaction;
const cycle = {
  id: 'cy1', card_id: 'c1', start_date: '2026-11-11', end_date: '2026-12-10', payment_due: '2026-12-30',
  deuda_ciclo_anterior: '0.00', deuda_ciclo_actual: '350.00', deuda_total: '350.00', ciclo_anterior_payment_due: null,
  transactions: [
    tx({ id: 't1', description: 'Comisión anual', category: 'COMISIONES_INTERESES' }),
    tx({ id: 't2', description: 'Nómina', category: 'NOMINA' as never }), // de ingreso: no debería estar aquí, no debe tronar
    tx({ id: 't3', description: 'Algo nuevo', category: 'CATEGORIA_DEL_FUTURO' as never }),
  ],
  active_installment_plans: [],
  near_cutoff_transactions: [],
} as unknown as CreditCycleWithBalance;
const adjustment = (over: Partial<CreditAdjustment>): CreditAdjustment => ({
  id: 'a1', card_id: 'c1', cycle_id: 'cy1', kind: 'charge', reason: 'interest', amount: '12.50', bank_balance: '0',
  app_balance: '0', applied_previous: '0.00', applied_current: '12.50', previous_cycle_id: null, note: null,
  adjustment_date: '2026-11-21', created_at: '2026-11-21T00:00:00Z', ...over,
});

async function mount() {
  const { default: CardDetailScreen } = await import('../../../app/(app)/credit/[cardId]/index');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(createElement(QueryClientProvider, { client: qc }, createElement(CardDetailScreen)));
}

describe('Fix C1 — detalle de tarjeta', () => {
  beforeEach(() => {
    api.offline = false;
    api.getAdjustments.mockResolvedValue([
      adjustment({ id: 'a1', reason: 'interest' }),
      adjustment({ id: 'a2', reason: 'motivo_nuevo' as never }),
    ]);
  });
  afterEach(() => vi.clearAllMocks());

  it('sin caché: primero "Cargando…", luego los datos — sin "Rendered more hooks"', async () => {
    const c = deferred<CreditCard>();
    const y = deferred<CreditCycleWithBalance>();
    api.getCard.mockReturnValue(c.promise);
    api.getCurrentCycle.mockReturnValue(y.promise);
    const r = await mount();
    expect(r.text()).toContain('Cargando tarjeta');
    c.resolve(card);
    y.resolve(cycle);
    for (let i = 0; i < 4; i++) await flush(); // tarjeta + ciclo, luego los ajustes
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const t = r.text();
    expect(t).toContain('Gastos del ciclo');
    expect(t).toContain('Comisiones e intereses');
    expect(t).toContain('Algo nuevo');
    expect(t).toContain('Ajustes con el banco');
    expect(t).toContain('Ajuste con el banco · Intereses');
    expect(t).toContain('Ajuste con el banco · Otro'); // motivo desconocido → neutro
    await r.unmount();
  });

  it('error al cargar y reintento: tampoco cambia el número de hooks', async () => {
    api.getCard.mockRejectedValueOnce(new Error('red')).mockResolvedValue(card);
    api.getCurrentCycle.mockResolvedValue(cycle);
    const r = await mount();
    await flush();
    expect(r.text()).toContain('No se pudo cargar la tarjeta');
    (r.container.querySelector('button') as HTMLButtonElement).click(); // Reintentar
    await flush();
    await flush();
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.text()).toContain('Gastos del ciclo');
    await r.unmount();
  });
});
