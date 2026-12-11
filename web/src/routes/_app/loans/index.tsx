import { createFileRoute } from '@tanstack/react-router';
import { LoansPage, parseLoansSearch } from '@/features/loans/LoansPage';

// Fase 9-1/9-2: préstamos recibidos y otorgados (`?tab=given`; gestión solo en escritorio).
export const Route = createFileRoute('/_app/loans/')({
  staticData: { title: 'Préstamos', mobile: false },
  validateSearch: parseLoansSearch,
  component: Page,
});

function Page() {
  const { tab } = Route.useSearch();
  return <LoansPage tab={tab === 'given' ? 'given' : 'received'} />;
}
