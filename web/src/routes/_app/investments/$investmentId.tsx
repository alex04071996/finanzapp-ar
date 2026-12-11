import { createFileRoute } from '@tanstack/react-router';
import { InvestmentDetailPage } from '@/features/investments/InvestmentDetailPage';

// Fase 10a-1: detalle de una inversión a plazo (estimado, ISR por ejercicio y cierre).
export const Route = createFileRoute('/_app/investments/$investmentId')({
  staticData: { title: 'Inversión', mobile: false },
  component: Page,
});

function Page() {
  const { investmentId } = Route.useParams();
  return <InvestmentDetailPage key={investmentId} investmentId={investmentId} />;
}
