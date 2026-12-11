import { cn } from 'cn';
import { useId, type ReactNode } from 'react';
import { errorMessage } from '@/lib/api/errors';

// Contenedor de bloque del Resumen (maqueta: radio 14, borde, superficie,
// padding 20/24). El título es un <h2> real enlazado con aria-labelledby.
export function Block({
  title,
  action,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn('flex min-w-0 flex-col gap-4 rounded-card border border-border bg-card px-6 py-5', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="font-sans text-base font-semibold text-foreground">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

// ── Estados de cada bloque ──
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('rounded-small bg-muted motion-safe:animate-pulse', className)} />;
}

export function LoadingRows({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-9" />
      ))}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-6 text-center text-sm">
      <p className="text-destructive">No se pudo cargar: {errorMessage(error)}</p>
      <button
        type="button"
        onClick={onRetry}
        className="cursor-pointer rounded-small border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted"
      >
        Reintentar
      </button>
    </div>
  );
}
