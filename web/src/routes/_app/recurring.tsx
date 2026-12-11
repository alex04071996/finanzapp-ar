import { createFileRoute } from '@tanstack/react-router';
import { RecurringPage } from '@/features/recurring/RecurringPage';

// Fase 8a-1: plantillas recurrentes y "Por confirmar" (solo escritorio).
export const Route = createFileRoute('/_app/recurring')({
  staticData: { title: 'Recurrentes', mobile: false },
  component: RecurringPage,
});
