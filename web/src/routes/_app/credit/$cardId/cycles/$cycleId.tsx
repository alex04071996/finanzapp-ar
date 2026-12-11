import { createFileRoute } from '@tanstack/react-router';
import { CycleDetailPage } from '@/features/credit/CycleDetailPage';

export const Route = createFileRoute('/_app/credit/$cardId/cycles/$cycleId')({
  staticData: { title: 'Ciclo', mobile: false },
  component: Page,
});

function Page() {
  const { cardId, cycleId } = Route.useParams();
  return <CycleDetailPage cardId={cardId} cycleId={cycleId} />;
}
