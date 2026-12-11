import { createFileRoute } from '@tanstack/react-router';
import { BudgetPage } from '@/features/budget/BudgetPage';
import { parseStatsSearch } from '@/features/stats/search';

// Fase 8a-2: presupuesto mensual (solo escritorio; mes en la URL, validado).
export const Route = createFileRoute('/_app/budget')({
  staticData: { title: 'Presupuesto', mobile: false },
  validateSearch: parseStatsSearch,
  component: Page,
});

function Page() {
  return <BudgetPage search={Route.useSearch()} />;
}
