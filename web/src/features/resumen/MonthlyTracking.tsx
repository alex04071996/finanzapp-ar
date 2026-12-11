import { useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import type { MonthlyGrowthStatus } from '@finanzapp/contracts';
import { capitalize, monthName, useFormatters } from '@/lib/format';
import { summaryQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from './Block';
import { metaOf } from '@/lib/labels';

// Seguimiento mensual — MISMO cálculo y presentación que la app (Fix P2): liquidez
// neta (Fase 10b) al día 1 del mes anterior | del mes actual | diferencia, con un
// punto de estado junto al mes anterior (color + etiqueta accesible) y la línea
// "movido a inversiones" (traspasos netos a/desde a plazo y bolsa).
const STATUS: Record<MonthlyGrowthStatus, { cls: string; label: string }> = {
  real_growth: { cls: 'bg-positive', label: 'Crecimiento real' },
  interest_masked: { cls: 'bg-warning', label: 'Crecimiento solo por rendimientos' },
  decline: { cls: 'bg-negative', label: 'Disminución' },
};

export function MonthlyTracking() {
  const fmt = useFormatters();
  const q = useQuery(summaryQuery());

  return (
    <Block title="Seguimiento mensual">
      {q.isPending ? (
        <LoadingRows rows={2} label="Cargando seguimiento mensual" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data.monthly_growth.previous_month ? (
        <EmptyState>Sin datos suficientes todavía.</EmptyState>
      ) : (
        (() => {
          const prev = q.data.monthly_growth.previous_month;
          const curMonth = q.data.snapshot_date.slice(0, 7);
          const variation = Number(prev.variation);
          const status = metaOf(STATUS, prev.status, { cls: 'bg-muted-foreground', label: 'Sin clasificar' });
          return (
            <>
              <div className="num grid grid-cols-3 gap-x-3 gap-y-1.5">
                <span className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                  {capitalize(monthName(prev.month))}
                  <span role="img" aria-label={status.label} className={cn('size-2 rounded-full', status.cls)} />
                </span>
                <span className="text-[0.8125rem] text-muted-foreground">{capitalize(monthName(curMonth))}</span>
                <span className="text-right text-[0.8125rem] text-muted-foreground">Diferencia</span>
                <span className="font-semibold text-foreground">{fmt.money(prev.start_balance)}</span>
                <span className="font-semibold text-foreground">{fmt.money(prev.end_balance)}</span>
                <span
                  className={cn(
                    'text-right font-semibold',
                    variation < 0 ? 'text-negative' : variation > 0 ? 'text-positive' : 'text-foreground',
                  )}
                >
                  {fmt.signedMoney(variation)}
                </span>
              </div>
              {prev.moved_to_investments !== undefined && Number(prev.moved_to_investments) !== 0 && (
                <p className="num text-[0.8125rem] text-foreground">
                  {Number(prev.moved_to_investments) > 0 ? 'Movido a inversiones' : 'Traído de inversiones'}: {fmt.money(Math.abs(Number(prev.moved_to_investments)))}
                  <span className="text-muted-foreground"> · ahorro sin rendimientos {fmt.signedMoney(prev.savings_ex_interest)}</span>
                </p>
              )}
              {Number(q.data.monthly_growth.current_month?.moved_to_investments ?? 0) !== 0 && (
                <p className="num text-[0.8125rem] text-foreground">
                  En {monthName(curMonth)}: {Number(q.data.monthly_growth.current_month!.moved_to_investments) > 0 ? 'movido a inversiones' : 'traído de inversiones'}{' '}
                  {fmt.money(Math.abs(Number(q.data.monthly_growth.current_month!.moved_to_investments)))}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {prev.moved_to_investments !== undefined
                  ? prev.cards_included
                    ? 'Liquidez neta al día 1 (débito − tarjetas)'
                    : 'Saldo de débito al día 1 (esas fotos no guardaron tarjetas)'
                  : Number(prev.start_term ?? 0) > 0 || Number(prev.end_term ?? 0) > 0
                    ? `Disponible + a plazo al día 1 (a plazo: ${fmt.money(prev.start_term ?? '0')} → ${fmt.money(prev.end_term ?? '0')})`
                    : 'Saldo de débito al día 1'}
                {prev.estimated && ' · * Datos estimados o reconstruidos del historial'}
              </p>
            </>
          );
        })()
      )}
    </Block>
  );
}
