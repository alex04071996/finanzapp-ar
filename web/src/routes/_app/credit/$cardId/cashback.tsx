import { createFileRoute } from '@tanstack/react-router';
import { CashbackPage } from '@/features/credit/CashbackPage';

export const Route = createFileRoute('/_app/credit/$cardId/cashback')({
  staticData: { title: 'Cashback', mobile: false },
  component: Page,
});

function Page() {
  const { cardId } = Route.useParams();
  return <CashbackPage cardId={cardId} />;
}
