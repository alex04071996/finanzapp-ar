import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { InvestmentsPage, parseInvestmentsSearch } from '@/features/investments/InvestmentsPage';

// Fase 10a-1: inversiones a plazo (activas e históricas con `?tab=closed`; gestión solo en escritorio).
// Fase 10a-2: `?tab=properties` = Inmuebles. Fase 10b: `?tab=brokers` = Bolsa.
export const Route = createFileRoute('/_app/investments/')({
  staticData: { title: 'Inversiones', mobile: false },
  validateSearch: parseInvestmentsSearch,
  component: Page,
});

function Page() {
  const { tab, dividend } = Route.useSearch();
  const navigate = useNavigate();
  // Fase 10b-1: `?dividend=<clave>` (alerta) abre su confirmación; al cerrarla se quita de la URL.
  return <InvestmentsPage tab={tab ?? 'active'} dividend={dividend} onDividendHandled={() => void navigate({ to: '/investments', search: { tab: 'brokers' }, replace: true })} />;
}
