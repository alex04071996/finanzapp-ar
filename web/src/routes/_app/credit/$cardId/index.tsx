import { createFileRoute } from '@tanstack/react-router';
import { CardDetailPage } from '@/features/credit/CardDetailPage';

export const Route = createFileRoute('/_app/credit/$cardId/')({
  staticData: { title: 'Tarjeta', mobile: false },
  component: Page,
});

function Page() {
  const { cardId } = Route.useParams();
  return <CardDetailPage key={cardId} cardId={cardId} />;
}
