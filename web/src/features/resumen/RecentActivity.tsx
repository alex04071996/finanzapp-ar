import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import type { MovementDto } from '@finanzapp/contracts';
import { dayMonth, useFormatters, type Formatters } from '@/lib/format';
import { movementAccount, movementChip } from '@/lib/labels';
import { recentMovementsQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from './Block';

export const RECENT_LIMIT = 6;

// Monto con signo SIEMPRE visible. Verde solo para ingresos e intereses; gastos,
// traspasos y pagos de tarjeta en el color de texto (maqueta). El signo de
// traspasos/pagos indica la dirección del dinero en esa cuenta.
export function movementAmount(m: MovementDto, fmt: Formatters): { text: string; positive: boolean } {
  const n = Number(m.amount);
  const text = fmt.signedMoney(m.flow === 'in' ? n : -n);
  return { text, positive: m.kind === 'income' || m.kind === 'interest' };
}

function useRecent() {
  return useQuery(recentMovementsQuery(RECENT_LIMIT));
}

export function RecentActivity() {
  const fmt = useFormatters();
  const q = useRecent();

  return (
    <Block title="Actividad reciente" className="flex-[2_1_560px] gap-3">
      {q.isPending ? (
        <LoadingRows rows={RECENT_LIMIT} label="Cargando actividad reciente" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState>Aún no hay movimientos.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <thead>
              <tr className="text-left text-xs tracking-[0.04em] text-muted-foreground">
                <th scope="col" className="pt-2 pr-2 pb-2.5 font-semibold">FECHA</th>
                <th scope="col" className="px-2 pt-2 pb-2.5 font-semibold">DESCRIPCIÓN</th>
                <th scope="col" className="px-2 pt-2 pb-2.5 font-semibold">CUENTA</th>
                <th scope="col" className="px-2 pt-2 pb-2.5 font-semibold">CATEGORÍA</th>
                <th scope="col" className="pt-2 pb-2.5 pl-2 text-right font-semibold">MONTO</th>
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((m) => {
                const amt = movementAmount(m, fmt);
                return (
                  <tr key={`${m.source}-${m.id}`} className="border-t border-border">
                    <td className="num py-2.75 pr-2 whitespace-nowrap text-muted-foreground">{dayMonth(m.date)}</td>
                    <td className="px-2 py-2.75 font-medium text-foreground">{m.description}</td>
                    <td className="px-2 py-2.75 text-muted-foreground">{movementAccount(m)}</td>
                    <td className="px-2 py-2.75">
                      <span className="inline-block rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground">
                        {movementChip(m)}
                      </span>
                    </td>
                    <td
                      className={cn(
                        'num py-2.75 pl-2 text-right font-semibold whitespace-nowrap',
                        amt.positive ? 'text-positive' : 'text-foreground',
                      )}
                    >
                      {amt.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Link to="/movements" className="inline-flex min-h-6 items-center self-start text-sm font-medium text-link hover:underline">
        Ver todos los movimientos →
      </Link>
    </Block>
  );
}

// Versión compacta (< 768 px): lista en vez de tabla.
export function RecentActivityCompact() {
  const fmt = useFormatters();
  const q = useRecent();
  return (
    <Block title="Últimos movimientos" className="gap-2">
      {q.isPending ? (
        <LoadingRows rows={RECENT_LIMIT} label="Cargando últimos movimientos" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState>Aún no hay movimientos.</EmptyState>
      ) : (
        <ul>
          {q.data.items.map((m) => {
            const amt = movementAmount(m, fmt);
            return (
              <li key={`${m.source}-${m.id}`} className="flex items-center gap-3 border-t border-border py-2.5">
                <span className="flex min-w-0 grow flex-col">
                  <span className="truncate font-medium text-foreground">{m.description}</span>
                  <span className="truncate text-[0.8125rem] text-muted-foreground">
                    {dayMonth(m.date)} · {movementAccount(m)} · {movementChip(m)}
                  </span>
                </span>
                <span className={cn('num shrink-0 font-semibold', amt.positive ? 'text-positive' : 'text-foreground')}>
                  {amt.text}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Block>
  );
}
