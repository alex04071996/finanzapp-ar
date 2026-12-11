import { createFileRoute } from '@tanstack/react-router';
import { CyclesPage } from '@/features/credit/CyclesPage';

export const Route = createFileRoute('/_app/credit/$cardId/cycles/')({
  staticData: { title: 'Ciclos', mobile: false },
  component: Page,
});

function Page() {
  const { cardId } = Route.useParams();
  return <CyclesPage cardId={cardId} />;
}
