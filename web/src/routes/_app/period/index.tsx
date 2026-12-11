import { createFileRoute } from '@tanstack/react-router';
import { PeriodPage } from '@/features/period/PeriodPage';

// Fase 3c-4: corte mensual (asistente + historial).
export const Route = createFileRoute('/_app/period/')({
  staticData: { title: 'Corte mensual', mobile: false },
  component: PeriodPage,
});
