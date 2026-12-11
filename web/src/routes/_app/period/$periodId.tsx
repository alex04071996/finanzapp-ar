import { createFileRoute } from '@tanstack/react-router';
import { PeriodDetailPage } from '@/features/period/PeriodDetailPage';

export const Route = createFileRoute('/_app/period/$periodId')({
  staticData: { title: 'Corte', mobile: false },
  component: Page,
});

function Page() {
  const { periodId } = Route.useParams();
  return <PeriodDetailPage key={periodId} periodId={periodId} />;
}
