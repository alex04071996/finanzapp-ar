import { createFileRoute } from '@tanstack/react-router';
import { BrokerDetailPage } from '@/features/brokers/BrokerDetailPage';

// Fase 10b: detalle de una casa de bolsa (posiciones, operaciones, dividendos, efectivo y precios).
export const Route = createFileRoute('/_app/investments/brokers/$brokerId')({
  staticData: { title: 'Casa de bolsa', mobile: false },
  component: Page,
});

function Page() {
  const { brokerId } = Route.useParams();
  return <BrokerDetailPage key={brokerId} brokerId={brokerId} />;
}
