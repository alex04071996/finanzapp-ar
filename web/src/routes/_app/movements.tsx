import { createFileRoute } from '@tanstack/react-router';
import { MobileMovements } from '@/features/movements/MobileMovements';
import { MovementsPage } from '@/features/movements/MovementsPage';
import { useIsDesktop } from '@/hooks/use-media-query';
import { parseMovementsSearch } from '@/features/movements/search';

// Fase 3c-1: filtros en la URL (validados: la URL es entrada del usuario).
export const Route = createFileRoute('/_app/movements')({
  staticData: { title: 'Movimientos', mobile: true },
  validateSearch: parseMovementsSearch,
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  // < 768 px: lista simplificada (Fase 3c-4).
  return useIsDesktop() ? <MovementsPage search={search} /> : <MobileMovements />;
}
