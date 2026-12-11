import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useFormatters } from '@/lib/format';
import { plansQuery } from '@/lib/queries';
import { Block, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { AvailableUncommitted } from './PlansPage';

// Fase 8b-1 — "Disponible sin comprometer" en el Resumen (y un enlace a Metas).
export function PlansSummaryBlock() {
  const fmt = useFormatters();
  const q = useQuery(plansQuery());
  if (q.isPending)
    return (
      <Block title="Disponible sin comprometer">
        <LoadingRows rows={1} label="Cargando metas" />
      </Block>
    );
  if (q.isError)
    return (
      <Block title="Disponible sin comprometer">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Block>
    );
  return (
    <div className="flex flex-col gap-1">
      <AvailableUncommitted data={q.data} fmt={fmt} compact />
      <Link to="/plans" className="self-end px-1 text-sm font-medium text-link underline-offset-4 hover:underline">
        Ver metas
      </Link>
    </div>
  );
}
