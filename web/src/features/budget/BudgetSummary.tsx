import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useFormatters } from '@/lib/format';
import { budgetQuery } from '@/lib/queries';
import { Block, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { catColor } from '@/features/stats/categories';
import { BudgetBar, StatusChip } from './BudgetBar';
import { budgetKeyLabel } from './logic';

// Fase 8a-2 — bloque "Presupuesto del mes" del Resumen: la barra global (si hay
// límite global) y las 3 categorías con mayor % usado. Sin límites: invitación.
export function BudgetSummary() {
  const fmt = useFormatters();
  const q = useQuery(budgetQuery());
  const action = (
    <Link to="/budget" className="text-sm font-medium text-link underline-offset-4 hover:underline">
      Ver presupuesto
    </Link>
  );
  if (q.isPending)
    return (
      <Block title="Presupuesto del mes">
        <LoadingRows rows={2} label="Cargando presupuesto" />
      </Block>
    );
  if (q.isError)
    return (
      <Block title="Presupuesto del mes">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Block>
    );
  const b = q.data;
  if (!b.has_limits)
    return (
      <Block title="Presupuesto del mes">
        <p className="text-sm text-muted-foreground">
          Aún no tienes límites.{' '}
          <Link to="/budget" className="font-medium text-link underline-offset-4 hover:underline">
            Configurar presupuesto
          </Link>
        </p>
      </Block>
    );
  const top = b.categories.slice(0, 3);
  return (
    <Block title="Presupuesto del mes" action={action}>
      <ul className="flex flex-col gap-3" aria-label="Avance del presupuesto">
        {[...(b.global.limit !== null ? [b.global] : []), ...top].map((l) => (
          <li key={l.key} className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-medium text-foreground">{l.key === 'GLOBAL' ? 'Global' : budgetKeyLabel(l.key)}</span>
              <StatusChip line={l} fmt={fmt} />
            </div>
            <BudgetBar line={l} color={l.key === 'GLOBAL' ? 'var(--series-1)' : catColor(l.key)} fmt={fmt} />
            <span className="num text-[0.8125rem] text-muted-foreground">
              {fmt.money(l.spent)} de {fmt.money(l.limit ?? 0)} · {l.pct_used} %
            </span>
          </li>
        ))}
      </ul>
    </Block>
  );
}
