import { createFileRoute } from '@tanstack/react-router';
import { StatsPage } from '@/features/stats/StatsPage';
import { parseStatsSearch } from '@/features/stats/search';

// Fase 7a-2: estadísticas de gasto (solo escritorio; mes en la URL, validado).
export const Route = createFileRoute('/_app/stats')({
  staticData: { title: 'Estadísticas', mobile: false },
  validateSearch: parseStatsSearch,
  component: Page,
});

function Page() {
  return <StatsPage search={Route.useSearch()} />;
}
