import { createFileRoute } from '@tanstack/react-router';
import { JobDetailPage } from '@/features/income/JobDetailPage';

// Fase 11-1: detalle de un trabajo (cobros, costos ligados y ganancia neta).
export const Route = createFileRoute('/_app/income/$jobId')({
  staticData: { title: 'Trabajo', mobile: false },
  component: Page,
});

function Page() {
  const { jobId } = Route.useParams();
  return <JobDetailPage key={jobId} jobId={jobId} />;
}
