import { createFileRoute } from '@tanstack/react-router';
import { CreditListPage } from '@/features/credit/CreditListPage';

// Fase 3c-2: lista de tarjetas. ?archived=true muestra también las archivadas.
export const Route = createFileRoute('/_app/credit/')({
  staticData: { title: 'Crédito', mobile: false },
  validateSearch: (raw: Record<string, unknown>): { archived?: true } =>
    raw.archived === true || raw.archived === 'true' ? { archived: true } : {},
  component: Page,
});

function Page() {
  const { archived } = Route.useSearch();
  return <CreditListPage archived={archived === true} />;
}
