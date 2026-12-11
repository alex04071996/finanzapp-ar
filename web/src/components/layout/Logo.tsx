import { cn } from 'cn';

// Marca (docs/design/marca.dc.html): cuadro índigo con línea ascendente blanca y
// punto teal. Logotipo en Space Grotesk 700, tracking −0.01em.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={cn('shrink-0', className)} aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="var(--brand)" />
      <path
        d="M9 27l7-7 5 4 10-11"
        fill="none"
        stroke="var(--palette-slate-0)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="31" cy="13" r="3" fill="var(--brand-accent)" />
    </svg>
  );
}

export function Logo({ className, onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark className="size-8" />
      <span
        className={cn(
          'font-display text-xl font-bold tracking-[-0.01em]',
          onDark ? 'text-(--nav-item-active-fg)' : 'text-foreground',
        )}
      >
        FinanzApp
      </span>
    </span>
  );
}
