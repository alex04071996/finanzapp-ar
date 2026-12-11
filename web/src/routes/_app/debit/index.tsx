import { createFileRoute } from '@tanstack/react-router';
import { DebitListPage } from '@/features/debit/DebitListPage';

// Fase 3c-3: lista de cuentas. ?archived=true muestra también las archivadas.
export const Route = createFileRoute('/_app/debit/')({
  staticData: { title: 'Débito', mobile: false },
  validateSearch: (raw: Record<string, unknown>): { archived?: true } =>
    raw.archived === true || raw.archived === 'true' ? { archived: true } : {},
  component: Page,
});

function Page() {
  const { archived } = Route.useSearch();
  return <DebitListPage archived={archived === true} />;
}
