import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import type { CardScheduleItem } from '@finanzapp/contracts';
import { dayOfMonth, monthShort, useFormatters } from '@/lib/format';
import { summaryQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from './Block';

interface ScheduleEvent {
  key: string;
  date: string;
  card: string;
  kind: 'payment' | 'cut_off';
  amount: string;
  overdue: boolean;
}

// Eventos próximos: fechas límite de pago (con su monto) y días de corte (con lo
// acumulado en el ciclo). Pagos vencidos se conservan (siguen pendientes).
export function scheduleEvents(items: CardScheduleItem[], today: string, max = 5): ScheduleEvent[] {
  const events: ScheduleEvent[] = [];
  for (const c of items) {
    if (c.payment) {
      events.push({
        key: `${c.card_id}-pay`,
        date: c.payment.date,
        card: c.card_name,
        kind: 'payment',
        amount: c.payment.amount,
        overdue: c.payment.days_until_due < 0,
      });
    }
    if (c.cut_off && c.cut_off.date >= today) {
      events.push({ key: `${c.card_id}-cut`, date: c.cut_off.date, card: c.card_name, kind: 'cut_off', amount: c.cut_off.amount, overdue: false });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind)).slice(0, max);
}

export function UpcomingPayments() {
  const fmt = useFormatters();
  const q = useQuery(summaryQuery());

  return (
    <Block
      title="Próximos pagos"
      className="grow gap-1"
      action={
        <Link to="/credit" className="inline-flex min-h-6 items-center self-start text-sm font-medium text-link hover:underline">
          Ver tarjetas
        </Link>
      }
    >
      {q.isPending ? (
        <LoadingRows rows={3} label="Cargando próximos pagos" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        (() => {
          const events = scheduleEvents(q.data.credit.card_schedule, q.data.snapshot_date);
          if (!events.length) return <EmptyState>Sin pagos ni cortes próximos.</EmptyState>;
          return (
            <ul className="mt-2">
              {events.map((e) => (
                <li key={e.key} className="flex items-center gap-3.5 border-t border-border py-2.5">
                  <span className="flex w-11 flex-col text-center leading-tight">
                    <span className="text-[0.6875rem] text-muted-foreground uppercase">{monthShort(e.date)}</span>
                    <span className="num text-lg font-bold text-foreground">{dayOfMonth(e.date)}</span>
                  </span>
                  <span className="flex grow flex-col">
                    <span className="font-semibold text-foreground">{e.card}</span>
                    <span className={cn('text-[0.8125rem]', e.overdue ? 'text-negative' : 'text-muted-foreground')}>
                      {e.kind === 'payment' ? (e.overdue ? 'Pago vencido' : 'Fecha límite de pago') : 'Día de corte'}
                    </span>
                  </span>
                  <span className={cn('num', e.kind === 'payment' ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                    {fmt.money(e.amount)}
                  </span>
                </li>
              ))}
            </ul>
          );
        })()
      )}
    </Block>
  );
}
