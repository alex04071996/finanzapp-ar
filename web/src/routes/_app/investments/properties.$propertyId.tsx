import { createFileRoute } from '@tanstack/react-router';
import { parsePropertySearch, PropertyDetailPage } from '@/features/properties/PropertyDetailPage';

// Fase 10a-2: detalle de un inmueble (avalúos, crédito, contrato y rentas, gastos y rentabilidad ?from&to).
export const Route = createFileRoute('/_app/investments/properties/$propertyId')({
  staticData: { title: 'Inmueble', mobile: false },
  validateSearch: parsePropertySearch,
  component: Page,
});

function Page() {
  const { propertyId } = Route.useParams();
  const search = Route.useSearch();
  return <PropertyDetailPage key={propertyId} propertyId={propertyId} search={search} />;
}
