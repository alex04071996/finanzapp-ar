import type { ActiveInstallmentPlan } from '@finanzapp/contracts';
import { useFormatters } from '@/lib/format';
import { installmentLabel } from './logic';

// Planes a meses activos de la TARJETA (Fix M1): incluye los que se originaron en
// un ciclo ya cerrado, mientras queden cuotas por cargar.
export function InstallmentPlans({ plans, currentCycleId }: { plans: ActiveInstallmentPlan[]; currentCycleId: string }) {
  const fmt = useFormatters();
  if (plans.length === 0) return <p className="text-sm text-muted-foreground">Sin compras a meses activas.</p>;
  return (
    <ul className="grid gap-3" aria-label="Planes a meses activos">
      {plans.map((p) => (
        <li key={p.id} className="flex justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0">
          <div className="min-w-0">
            <p className="truncate font-medium">{p.description}</p>
            <p className="text-[0.8125rem] text-muted-foreground">
              {installmentLabel(p)}
              {p.cycle_id !== currentCycleId && ' · de un ciclo anterior'}
            </p>
          </div>
          <div className="text-right">
            <p className="num font-semibold">{fmt.money(p.installment_amount)}/mes</p>
            <p className="num text-[0.8125rem] text-muted-foreground">de {fmt.money(p.amount)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
