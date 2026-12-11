import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { MovementDto } from '@finanzapp/contracts';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { KIND_LABELS, movementChip } from '@/lib/labels';
import { movementsInfiniteQuery } from '@/lib/queries';
import { accountDisplay, amountDisplay } from './display';
import { ReversalBadge } from './ReversalBadge';
import { MovementDetailSheet } from './MovementDetailSheet';
import { labelOf } from '@/lib/labels';

// Vista móvil (< 768 px, Fase 3c-4): últimos movimientos en una lista apta para
// el teléfono (objetivos ≥ 44 px), con "Cargar más" y el mismo panel de detalle
// (editar/eliminar según `editable`). Los filtros y el Excel quedan en escritorio.
export function MobileMovements() {
  const fmt = useFormatters();
  const q = useInfiniteQuery(movementsInfiniteQuery({ sort: 'date_desc' }));
  const [selected, setSelected] = useState<MovementDto | null>(null);
  const [notice, setNotice] = useState('');
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="font-display text-2xl font-semibold">Últimos movimientos</h1>
        <p className="text-sm text-muted-foreground">Filtros y exportación, en escritorio.</p>
      </div>
      <section aria-label="Lista de movimientos" className="rounded-card border border-border bg-card">
        {q.isPending ? (
          <div className="p-4">
            <LoadingRows rows={6} label="Cargando movimientos" />
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState>Aún no hay movimientos.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((m) => {
              const amt = amountDisplay(m, fmt);
              return (
                <li key={`${m.source}-${m.id}`}>
                  <button
                    type="button"
                    data-movement-open
                    onClick={() => setSelected(m)}
                    className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="flex min-w-0 grow flex-col">
                      <span className="truncate font-medium text-foreground">
                        {m.description}
                        <ReversalBadge m={m} />
                      </span>
                      <span className="truncate text-[0.8125rem] text-muted-foreground">
                        <span className="num">{dmy(m.date)}</span> · {accountDisplay(m)} · {labelOf(KIND_LABELS, m.kind, 'Movimiento')}
                        {(m.category || m.categorizable) && ` · ${movementChip(m)}`}
                      </span>
                    </span>
                    <span className={cn('num shrink-0 font-semibold', amt.tone === 'positive' ? 'text-positive' : 'text-foreground')}>
                      <span aria-hidden="true">{amt.text}</span>
                      <span className="sr-only">{amt.sr}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {q.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          className="h-11 aria-disabled:cursor-progress aria-disabled:opacity-70"
          aria-disabled={q.isFetchingNextPage || undefined}
          onClick={() => {
            if (!q.isFetchingNextPage) void q.fetchNextPage();
          }}
        >
          {q.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
        </Button>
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
    </div>
  );
}
