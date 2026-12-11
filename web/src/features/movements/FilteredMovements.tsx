import { useCallback, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { MovementDto, MovementSort, MovementsFilter } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { MovementDetailSheet } from './MovementDetailSheet';
import { MovementsTable } from './MovementsTable';
import { movementsInfiniteQuery } from '@/lib/queries';

// Movimientos de un filtro fijo (ciclo de crédito en 3c-2, cuenta de débito en
// 3c-3): la MISMA tabla y el mismo panel de detalle que Movimientos, con
// "Cargar más". Editar/eliminar según `editable` y `lock_reason` del servidor.
export function FilteredMovements({
  filter,
  emptyText,
  loadingLabel,
}: {
  filter: Omit<MovementsFilter, 'sort'>;
  emptyText: string;
  loadingLabel: string;
}) {
  const [sort, setSort] = useState<MovementSort>('date_desc');
  const q = useInfiniteQuery(movementsInfiniteQuery({ ...filter, sort }));
  const [selected, setSelected] = useState<MovementDto | null>(null);
  const [notice, setNotice] = useState('');
  const onOpen = useCallback((m: MovementDto) => setSelected(m), []);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      {q.isPending ? (
        <LoadingRows rows={5} label={loadingLabel} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState>{emptyText}</EmptyState>
      ) : (
        <>
          <MovementsTable items={items} sort={sort} onSort={setSort} onOpen={onOpen} />
          {q.hasNextPage && (
            <Button
              variant="outline"
              className="self-start aria-disabled:cursor-progress aria-disabled:opacity-70"
              aria-disabled={q.isFetchingNextPage || undefined}
              onClick={() => {
                if (!q.isFetchingNextPage) void q.fetchNextPage();
              }}
            >
              {q.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
            </Button>
          )}
        </>
      )}
      <p className="sr-only" role="status">
        {notice}
      </p>
      <MovementDetailSheet
        movement={selected}
        onClose={() => setSelected(null)}
        onDone={(msg) => {
          setSelected(null);
          setNotice(msg);
        }}
      />
    </>
  );
}
