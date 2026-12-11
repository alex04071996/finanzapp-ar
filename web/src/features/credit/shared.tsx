import type { ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ChevronRight, Download } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { saveBlob } from '@/lib/api/client';
import { errorMessage } from '@/lib/api/errors';
import { dueStatus, type DueTone } from './logic';

// Piezas compartidas de las pantallas de Crédito (Fase 3c-2).

// Ruta de navegación: Crédito › Tarjeta › …  Cada paso es un <Link> tipado que
// arma el llamador (CRUMB_LINK da el estilo); el último es la página actual.
export const CRUMB_LINK = 'inline-flex min-h-6 items-center text-link hover:underline';

export function Breadcrumbs({ links, current }: { links: ReactNode[]; current: string }) {
  return (
    <nav aria-label="Ruta de navegación">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {links.map((l, i) => (
          <li key={i} className="flex items-center gap-1">
            {l}
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </li>
        ))}
        <li aria-current="page" className="font-medium text-foreground">
          {current}
        </li>
      </ol>
    </nav>
  );
}

const DUE_CLASS: Record<DueTone, string> = {
  overdue: 'bg-destructive/10 text-negative',
  today: 'bg-destructive/10 text-negative',
  soon: 'bg-warning/10 text-warning',
  normal: 'bg-muted text-muted-foreground',
};

// Chip de vencimiento: texto siempre ("Vence en 3 días"); el color refuerza.
export function DueChip({ days }: { days: number }) {
  const s = dueStatus(days);
  return (
    <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', DUE_CLASS[s.tone])}>
      {s.label}
    </span>
  );
}

// Indicador "etiqueta + valor" de los bloques.
export function Stat({ label, value, hint, emphasis }: { label: string; value: ReactNode; hint?: ReactNode; emphasis?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[0.8125rem] text-muted-foreground">{label}</span>
      <span className={cn('num font-semibold text-foreground', emphasis ? 'text-[1.75rem] leading-tight' : 'text-lg')}>{value}</span>
      {hint && <span className="text-[0.8125rem] text-muted-foreground">{hint}</span>}
    </div>
  );
}

// Botón "Exportar a Excel" (descarga con el cliente autenticado). Sin `disabled`
// mientras trabaja (conserva el foco); el error del servidor se muestra tal cual.
export function ExportButton({
  label = 'Exportar a Excel',
  run,
  variant = 'outline',
  size = 'lg',
}: {
  label?: string;
  run: () => Promise<{ blob: Blob; filename: string }>;
  variant?: 'outline' | 'ghost';
  size?: 'lg' | 'sm';
}) {
  const m = useMutation({ mutationFn: run, onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        variant={variant}
        size={size}
        className={cn(size === 'lg' && 'h-10', 'aria-disabled:cursor-progress aria-disabled:opacity-70')}
        aria-disabled={m.isPending || undefined}
        aria-busy={m.isPending || undefined}
        onClick={() => {
          if (!m.isPending) m.mutate();
        }}
      >
        <Download aria-hidden="true" />
        {m.isPending ? 'Exportando…' : label}
      </Button>
      {m.isError && (
        <span role="alert" className="text-[0.8125rem] text-destructive">
          No se pudo exportar: {errorMessage(m.error)}
        </span>
      )}
    </span>
  );
}
