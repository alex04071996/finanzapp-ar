import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { notificationIcon, notificationTarget, setAlertsPanelOpen } from '@/lib/notifications';
import { unreadNotificationsQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from './Block';

const MAX = 4;

export function AlertsPanel() {
  const q = useQuery(unreadNotificationsQuery());

  return (
    <Block title="Alertas" className="flex-[1_1_320px] gap-1">
      {q.isPending ? (
        <LoadingRows rows={3} label="Cargando alertas" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.notifications.length === 0 ? (
        <>
          <EmptyState>Sin alertas pendientes.</EmptyState>
          {/* Fase 12-1: las leídas quedan en el historial del panel de la campana. */}
          {(q.data.history?.length ?? 0) > 0 && (
            <div className="flex justify-end pt-1">
              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setAlertsPanelOpen(true)}>
                Ver historial
              </Button>
            </div>
          )}
        </>
      ) : (
        <ul className="mt-2">
          {q.data.notifications.slice(0, MAX).map((n) => {
            const { icon: Icon, color } = notificationIcon(n.type);
            return (
              <li key={n.id} className="border-t border-border">
                <Link
                  {...notificationTarget(n)}
                  className="flex items-center gap-3.5 rounded-small py-3 text-foreground hover:bg-muted/60"
                >
                  <Icon className="size-5.5 shrink-0" style={{ color }} aria-hidden="true" />
                  <span className="flex min-w-0 grow flex-col">
                    <span className="font-semibold">{n.title}</span>
                    <span className="line-clamp-2 text-[0.8125rem] text-muted-foreground">{n.message}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {q.data && q.data.count > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-sm text-muted-foreground">
          <span>{q.data.count > MAX ? `y ${q.data.count - MAX} más sin leer` : ''}</span>
          {/* Fase 3c-4: "Ver todas" abre el panel de la campana (sin página propia). */}
          <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setAlertsPanelOpen(true)}>
            Ver todas las alertas
          </Button>
        </div>
      )}
    </Block>
  );
}
