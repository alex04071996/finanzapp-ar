import { createFileRoute } from '@tanstack/react-router';
import { AccountDetailPage } from '@/features/debit/AccountDetailPage';

export const Route = createFileRoute('/_app/debit/$accountId')({
  staticData: { title: 'Cuenta', mobile: false },
  component: Page,
});

function Page() {
  const { accountId } = Route.useParams();
  return <AccountDetailPage key={accountId} accountId={accountId} />;
}
