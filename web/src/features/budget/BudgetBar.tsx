import { CircleAlert, CircleCheck, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { BudgetLine } from '@finanzapp/contracts';
import { cn } from 'cn';
import type { Formatters } from '@/lib/format';
import { barPct, statusText } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — barra de avance: gastado (color de la categoría), comprometido
// (mismo color, rayado y más claro) y la pista hasta el límite. El exceso nunca
// se indica solo con color: el chip lleva ícono + texto ("Excedido por $X") y
// la barra, un borde y una marca en el 100 %.
// ─────────────────────────────────────────────────────────────────────────

export function BudgetBar({
  line,
  color,
  fmt,
  size = 'md',
}: {
  line: BudgetLine;
  color: string;
  fmt: Formatters;
  size?: 'md' | 'lg';
}) {
  const limit = Number(line.limit ?? 0);
  const spent = Math.max(0, Number(line.spent));
  const committed = Number(line.committed);
  const spentW = barPct(spent, limit);
  const committedW = Math.min(100 - spentW, barPct(committed, limit));
  const over = line.status === 'over';
  const label =
    `Gastado ${fmt.money(line.spent)} de ${fmt.money(line.limit ?? 0)} (${line.pct_used ?? 0} %)` +
    (committed > 0 ? `; comprometido ${fmt.money(line.committed)}` : '') +
    (over ? '; límite rebasado' : '');
  return (
    <div
      role="img"
      aria-label={label}
      className={cn(
        'relative w-full overflow-hidden rounded-full bg-muted',
        size === 'lg' ? 'h-3.5' : 'h-2.5',
        over && 'ring-2 ring-negative ring-offset-1 ring-offset-card',
      )}
    >
      <div className="absolute inset-y-0 left-0" style={{ width: `${spentW}%`, background: color }} />
      {committedW > 0 && (
        <div
          className="absolute inset-y-0 opacity-55"
          style={{
            left: `${spentW}%`,
            width: `${committedW}%`,
            background: `repeating-linear-gradient(135deg, ${color} 0 3px, transparent 3px 6px)`,
          }}
        />
      )}
    </div>
  );
}

const ICON = { ok: CircleCheck, near: TriangleAlert, reached: CircleAlert, over: OctagonAlert, none: CircleCheck } as const;
const TONE = {
  ok: 'text-positive',
  near: 'text-warning',
  reached: 'text-warning',
  over: 'text-negative',
  none: 'text-muted-foreground',
} as const;

export function StatusChip({ line, fmt }: { line: BudgetLine; fmt: Formatters }) {
  const Icon = ICON[line.status] ?? CircleCheck;
  return (
    <span className={cn('inline-flex items-center gap-1 text-[0.8125rem] font-medium whitespace-nowrap', TONE[line.status] ?? TONE.none)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {statusText(line, fmt.money)}
    </span>
  );
}
