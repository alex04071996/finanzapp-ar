import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Bell, Check } from 'lucide-react';
import type { Notification } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { notificationsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { notificationIcon, notificationTarget, relativeTime, setAlertsPanelOpen, useAlertsPanelOpen } from '@/lib/notifications';
import { unreadNotificationsQuery } from '@/lib/queries';
import { iconButton } from './icon-button';

// Campana con contador real de no leídas (comparte caché con el bloque "Alertas"
// del Resumen; sin sondeo). Fase 3c-4: abre un PANEL DESPLEGABLE (sin página
// propia) con las no leídas, navegar a su destino, marcar una y marcar todas.
// Fase 12-1: debajo, "Historial" con las leídas (las 30 más recientes; leer no resuelve el
// pendiente: sigue en su lista hasta confirmarlo u omitirlo).
export function AlertsButton() {
  const { data } = useQuery(unreadNotificationsQuery());
  const open = useAlertsPanelOpen();
  const count = data?.count ?? 0;
  const label = count === 0 ? 'Alertas, ninguna sin leer' : `Alertas, ${count} sin leer`;

  return (
    <Popover open={open} onOpenChange={setAlertsPanelOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={`${iconButton} relative`} aria-label={label}>
          <Bell className="size-5" aria-hidden="true" />
          {count > 0 && (
            <span
              aria-hidden="true"
              className="num absolute top-1.5 right-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-(--badge-bg) px-1 text-[0.625rem] font-bold text-(--badge-fg)"
            >
              {count > 99 ? '99+' : count}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-1.5rem))] gap-0 p-0" aria-label="Alertas">
        <AlertsPanelContent onNavigate={() => setAlertsPanelOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

export function AlertsPanelContent({ onNavigate }: { onNavigate: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery(unreadNotificationsQuery());
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const markOne = useMutation({ mutationFn: (id: string) => notificationsApi.markRead(id), onSettled: refresh });
  const markAll = useMutation({ mutationFn: notificationsApi.markAllRead, onSettled: refresh });
  const items = q.data?.notifications ?? [];
  const history = q.data?.history ?? [];
  const count = q.data?.count ?? 0;

  function go(n: Notification) {
    markOne.mutate(n.id);
    onNavigate();
    void navigate(notificationTarget(n));
  }

  return (
    <div className="flex max-h-[min(32rem,calc(100dvh-6rem))] flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">
          Alertas{count > 0 && <span className="font-normal text-muted-foreground"> · {count} sin leer</span>}
        </h2>
        {count > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 aria-disabled:opacity-70"
            aria-disabled={markAll.isPending || undefined}
            onClick={() => {
              if (!markAll.isPending) markAll.mutate();
            }}
          >
            Marcar todas como leídas
          </Button>
        )}
      </div>
      {q.isPending ? (
        <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">
          Cargando alertas…
        </p>
      ) : q.isError ? (
        <p role="alert" className="px-4 py-6 text-center text-sm text-destructive">
          No se pudieron cargar: {errorMessage(q.error)}
        </p>
      ) : (
        <div className="overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">No tienes alertas sin leer.</p>
          ) : (
            <ul aria-label="Alertas sin leer">
              {items.map((n) => {
                const { icon: Icon, color } = notificationIcon(n.type);
                return (
                  <li key={n.id} className="flex items-start gap-1 border-b border-border last:border-0">
                    <button
                      type="button"
                      onClick={() => go(n)}
                      className="flex min-h-11 min-w-0 grow items-start gap-3 px-4 py-3 text-left hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <Icon className="mt-0.5 size-5 shrink-0" style={{ color }} aria-hidden="true" />
                      <span className="flex min-w-0 flex-col">
                        <span className="font-semibold text-foreground">{n.title}</span>
                        <span className="line-clamp-2 text-[0.8125rem] text-muted-foreground">{n.message}</span>
                        <span className="mt-0.5 text-xs text-muted-foreground">{relativeTime(n.created_at)}</span>
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="mt-1.5 mr-1.5 size-11 shrink-0"
                      aria-label={`Marcar como leída: ${n.title}`}
                      onClick={() => markOne.mutate(n.id)}
                    >
                      <Check aria-hidden="true" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {history.length > 0 && <HistorySection items={history} onGo={(n) => (onNavigate(), void navigate(notificationTarget(n)))} />}
        </div>
      )}
      {(markOne.isError || markAll.isError) && (
        <p role="alert" className="border-t border-border px-4 py-2 text-sm text-destructive">
          {errorMessage(markOne.error ?? markAll.error)}
        </p>
      )}
    </div>
  );
}

/** Fase 12-1: las leídas, de la más reciente a la más antigua (abrir no cambia nada). */
function HistorySection({ items, onGo }: { items: Notification[]; onGo: (n: Notification) => void }) {
  return (
    <details className="border-t border-border">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold text-foreground hover:bg-muted/60">
        Historial ({items.length})
      </summary>
      <ul aria-label="Historial de alertas leídas">
        {items.map((n) => {
          const { icon: Icon } = notificationIcon(n.type);
          return (
            <li key={n.id} className="border-t border-border">
              <button
                type="button"
                onClick={() => onGo(n)}
                className="flex min-h-11 w-full min-w-0 items-start gap-3 px-4 py-3 text-left hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium text-foreground">{n.title}</span>
                  <span className="line-clamp-2 text-[0.8125rem] text-muted-foreground">{n.message}</span>
                  <span className="mt-0.5 text-xs text-muted-foreground">
                    {relativeTime(n.created_at)}
                    {n.read_at ? ` · leída ${relativeTime(n.read_at).toLocaleLowerCase('es')}` : ''}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
