import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ExpectedDividendDto } from '@finanzapp/contracts';
import { brokersApi } from '@/api/endpoints/brokers';
import { QUERY_KEYS } from '@/constants/config';
import { dividendKeyOf } from './dividendKey';
import { useOfflineData, usePendings } from './runtime';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1 — dividendos esperados "por confirmar" en el móvil: en línea,
// GET /api/brokers/expected-dividends; sin conexión (o con un error), la sección
// `brokers.expected_dividends` del paquete. Lo que ya está en la cola (confirmar u
// omitir sin enviar) no se vuelve a mostrar. Servidor < v1.22.0: lista vacía.
// ─────────────────────────────────────────────────────────────────────────

export function useExpectedDividends() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.EXPECTED_DIVIDENDS, queryFn: brokersApi.expectedDividends, enabled: !offline, retry: false });
  const { all } = usePendings();
  const queued = useMemo(
    () => new Set(all.filter((p) => p.type === 'dividend_confirm' || p.type === 'dividend_skip').map((p) => dividendKeyOf(p.op)).filter(Boolean)),
    [all],
  );
  const cached = bundle?.brokers?.expected_dividends ?? null;
  const source = (offline ? cached : (q.data ?? cached)) ?? null;
  const items: ExpectedDividendDto[] = (source?.pending ?? []).filter((o) => !queued.has(o.key));
  return { items, offline, loading: !offline && q.isLoading && !cached, refetch: () => q.refetch() };
}
