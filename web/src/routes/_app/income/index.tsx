import { createFileRoute } from '@tanstack/react-router';
import { IncomePage, parseIncomeSearch } from '@/features/income/IncomePage';

// Fase 11-1: ingresos extra — trabajos y clientes (`?tab=clients`; gestión solo en escritorio).
// Fase 11-2: filtros `?kind=service|item&origin=…` ('' = sin origen).
export const Route = createFileRoute('/_app/income/')({
  staticData: { title: 'Ingresos extra', mobile: false },
  validateSearch: parseIncomeSearch,
  component: Page,
});

function Page() {
  const { tab, kind, origin } = Route.useSearch();
  return <IncomePage tab={tab === 'clients' ? 'clients' : 'jobs'} filters={{ kind, origin }} />;
}
