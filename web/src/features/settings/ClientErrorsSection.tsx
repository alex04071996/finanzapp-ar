import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ClientErrorItem, ClientErrorSource } from '@finanzapp/contracts';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { dmyInstant } from '@/lib/dates';
import { labelOf } from '@/lib/labels';
import { clientErrorsQuery } from '@/lib/queries';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — Ajustes → "Errores de la app" (solo lectura): los errores que el
// APK atrapó (pantalla con "Algo salió mal" o error global) y envió al
// sincronizar. Sin datos financieros: el teléfono limpia el texto. La traza se
// despliega por error.
// ─────────────────────────────────────────────────────────────────────────

const SOURCE_LABELS: Record<ClientErrorSource, string> = {
  boundary: 'Pantalla',
  global: 'Global',
  test: 'Prueba',
};
const PAGE = 20;

/** "26/11/2026 10:01" en la zona de la instancia. */
export function dmyHm(iso: string, timeZone = 'America/Mexico_City'): string {
  const hm = new Intl.DateTimeFormat('es-MX', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  return `${dmyInstant(iso, timeZone)} ${hm}`;
}

export function ClientErrorsSection() {
  const q = useQuery(clientErrorsQuery());
  const [shown, setShown] = useState(PAGE);

  return (
    <Block title="Errores de la app">
      <p className="text-sm text-muted-foreground">
        Errores que la app del teléfono atrapó y envió al sincronizar (sin montos ni datos de tus cuentas).
        {q.data ? ` Se conservan ${q.data.retention_days} días, hasta ${q.data.max_per_user}.` : ''}
      </p>
      {q.isPending ? (
        <LoadingRows rows={2} label="Cargando errores" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState>Sin errores registrados.</EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-border" aria-label="Errores de la app">
            {q.data.items.slice(0, shown).map((e) => (
              <ErrorRow key={e.id} e={e} />
            ))}
          </ul>
          {q.data.items.length > shown && (
            <Button variant="outline" size="sm" className="self-start" onClick={() => setShown((n) => n + PAGE)}>
              Ver más ({q.data.items.length - shown})
            </Button>
          )}
        </>
      )}
    </Block>
  );
}

function ErrorRow({ e }: { e: ClientErrorItem }) {
  const trace = [e.stack, e.component_stack ? `Componentes:${e.component_stack}` : null].filter(Boolean).join('\n\n');
  return (
    <li className="py-2 text-sm">
      <details className="group">
        <summary className="flex cursor-pointer list-none flex-col gap-1 rounded-md py-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-muted-foreground">
            <span className="num">{dmyHm(e.occurred_at)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {e.platform === 'android' ? 'Android' : 'Web'} <span className="num">{e.app_version}</span>
            </span>
            {e.screen && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-xs">{e.screen}</span>
              </>
            )}
            <Badge variant={e.fatal ? 'destructive' : 'outline'}>{e.fatal ? 'Fatal' : labelOf(SOURCE_LABELS, e.source)}</Badge>
          </span>
          <span className="break-words text-foreground">{e.message}</span>
          <span className={cn('text-[0.8125rem] group-open:hidden', trace ? 'text-link' : 'text-muted-foreground')}>
            {trace ? 'Ver traza' : 'Sin traza'}
          </span>
        </summary>
        {trace && (
          <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap break-words text-foreground">
            {trace}
          </pre>
        )}
      </details>
    </li>
  );
}
