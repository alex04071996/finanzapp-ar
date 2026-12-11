import { createFileRoute } from '@tanstack/react-router';
import { LoanDetailPage } from '@/features/loans/LoanDetailPage';

// Fase 9-1: detalle de un préstamo (tabla de amortización, abonos y conciliación).
export const Route = createFileRoute('/_app/loans/$loanId')({
  staticData: { title: 'Préstamo', mobile: false },
  component: Page,
});

function Page() {
  const { loanId } = Route.useParams();
  return <LoanDetailPage key={loanId} loanId={loanId} />;
}
