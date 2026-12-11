import { useCallback, useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Download, Tags } from 'lucide-react';
import type { MovementDto, MovementRef, MovementSort } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { saveBlob } from '@/lib/api/client';
import { movementsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { useToday } from '@/lib/dates';
import { movementsInfiniteQuery } from '@/lib/queries';
import { MovementDetailSheet } from './MovementDetailSheet';
import { MovementsFilters } from './MovementsFilters';
import { MovementsTable, rowKey, type TableSelection } from './MovementsTable';
import { CategorizeDialog } from './CategorizeDialog';
import { hasActiveFilters, parseMovementsSearch, toMovementsFilter, type MovementsSearch } from './search';

// Página Movimientos (Fase 3c-1): feed completo con filtros del lado del
// servidor reflejados en la URL, "Cargar más" por cursor, detalle con
// editar/eliminar y exportación a Excel con los mismos filtros.
export function MovementsPage({ search }: { search: MovementsSearch }) {
  const navigate = useNavigate({ from: '/movements' });
  const today = useToday();
  const filter = toMovementsFilter(search, today);
  const q = useInfiniteQuery(movementsInfiniteQuery(filter));
  const [selected, setSelected] = useState<MovementDto | null>(null);
  const [notice, setNotice] = useState('');
  // Fase 7a-1: selección para "Asignar categoría"; se reinicia al cambiar el filtro.
  const filterKey = JSON.stringify(filter);
  const [picked, setPicked] = useState<{ filterKey: string; refs: Map<string, MovementRef> }>({ filterKey, refs: new Map() });
  const refs = useMemo(() => (picked.filterKey === filterKey ? picked.refs : new Map<string, MovementRef>()), [picked, filterKey]);
  const [categorizeOpen, setCategorizeOpen] = useState(false);
  const [bulkResult, setBulkResult] = useState('');
  const selection = useMemo<TableSelection>(() => {
    const update = (fn: (next: Map<string, MovementRef>) => void) =>
      setPicked((prev) => {
        const next = new Map(prev.filterKey === filterKey ? prev.refs : []);
        fn(next);
        return { filterKey, refs: next };
      });
    return {
      keys: new Set(refs.keys()),
      toggle: (m, on) => update((n) => (on ? n.set(rowKey(m), { source: m.source, id: m.id }) : n.delete(rowKey(m)))),
      toggleAll: (list, on) =>
        update((n) => list.forEach((m) => (on ? n.set(rowKey(m), { source: m.source, id: m.id }) : n.delete(rowKey(m))))),
    };
  }, [refs, filterKey]);

  const setSearch = useCallback(
    (patch: Partial<MovementsSearch>) =>
      void navigate({ search: (prev) => parseMovementsSearch({ ...prev, ...patch }), replace: true }),
    [navigate],
  );
  const onSort = useCallback((sort: MovementSort) => setSearch({ sort }), [setSearch]);
  const onOpen = useCallback((m: MovementDto) => setSelected(m), []);

  const exporter = useMutation({
    mutationFn: () => movementsApi.export(filter),
    onSuccess: ({ blob, filename }) => {
      saveBlob(blob, filename);
      setNotice(`Exportado: ${filename}`);
    },
  });

  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const nextPageError = q.isFetchNextPageError ? q.error : null;
  const fetchNext = () => void q.fetchNextPage();
  // "Cargar más" sin perder el lugar: el botón no se deshabilita (perdería el
  // foco) y, al llegar la página, el foco pasa al primer movimiento nuevo.
  const loadMore = async () => {
    if (q.isFetchingNextPage) return;
    const n = items.length;
    const res = await q.fetchNextPage();
    if (res.isSuccess) {
      requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('[data-movement-open]')[n]?.focus());
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Movimientos" description="Todos tus movimientos de crédito y débito." />
        <Button
          variant="outline"
          size="lg"
          className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
          onClick={() => {
            if (!exporter.isPending) exporter.mutate();
          }}
          aria-disabled={exporter.isPending || undefined}
          aria-busy={exporter.isPending || undefined}
        >
          <Download aria-hidden="true" />
          {exporter.isPending ? 'Exportando…' : 'Exportar a Excel'}
        </Button>
      </div>
      {exporter.isError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          No se pudo exportar: {errorMessage(exporter.error)}
        </p>
      )}

      <MovementsFilters
        search={search}
        today={today}
        onChange={setSearch}
        onClear={() => void navigate({ search: {}, replace: true })}
      />

      <section aria-label="Lista de movimientos" className="flex flex-col gap-3 rounded-card border border-border bg-card px-5 py-4">
        {q.isPending ? (
          <LoadingRows rows={8} label="Cargando movimientos" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2">
            <EmptyState>Sin movimientos con estos filtros.</EmptyState>
            {hasActiveFilters(search) && (
              <Button variant="outline" onClick={() => void navigate({ search: {}, replace: true })}>
                Limpiar filtros
              </Button>
            )}
          </div>
        ) : (
          <>
            {/* Fase 7a-1: clasificación masiva (seleccionados o todo lo filtrado). */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[0.8125rem] text-muted-foreground" aria-live="polite">
                {refs.size
                  ? `${refs.size.toLocaleString('es-MX')} seleccionados`
                  : bulkResult || 'Selecciona gastos o depósitos para clasificarlos, o asigna a todo lo filtrado.'}
              </p>
              <div className="flex gap-2">
                {refs.size > 0 && (
                  <Button variant="ghost" onClick={() => setPicked({ filterKey, refs: new Map() })}>
                    Quitar selección
                  </Button>
                )}
                <Button variant="outline" onClick={() => setCategorizeOpen(true)}>
                  <Tags aria-hidden="true" />
                  Asignar categoría
                </Button>
              </div>
            </div>
            <MovementsTable
              items={items}
              sort={search.sort ?? 'date_desc'}
              onSort={onSort}
              onOpen={onOpen}
              selection={selection}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-[0.8125rem] text-muted-foreground" aria-live="polite">
                Mostrando {items.length} {items.length === 1 ? 'movimiento' : 'movimientos'}
                {q.hasNextPage ? '' : ' (todos)'}
              </p>
              {q.hasNextPage && (
                <Button
                  variant="outline"
                  className="aria-disabled:cursor-progress aria-disabled:opacity-70"
                  onClick={() => void loadMore()}
                  aria-disabled={q.isFetchingNextPage || undefined}
                  aria-busy={q.isFetchingNextPage || undefined}
                >
                  {q.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
                </Button>
              )}
            </div>
            {nextPageError && <ErrorState error={nextPageError} onRetry={fetchNext} />}
          </>
        )}
      </section>

      <p className="sr-only" role="status">
        {notice}
      </p>

      <CategorizeDialog
        open={categorizeOpen}
        onOpenChange={setCategorizeOpen}
        selected={[...refs.values()]}
        filter={filter}
        onDone={(msg) => {
          setCategorizeOpen(false);
          setPicked({ filterKey, refs: new Map() });
          setBulkResult(msg);
        }}
      />

      <MovementDetailSheet
        movement={selected}
        onClose={() => setSelected(null)}
        onDone={(msg) => {
          setSelected(null);
          setNotice(msg);
        }}
      />
    </div>
  );
}
