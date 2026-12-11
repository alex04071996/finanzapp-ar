import { createFileRoute } from '@tanstack/react-router';
import { PlansPage } from '@/features/plans/PlansPage';

// Fase 8b-1: metas de ahorro y compras planificadas (solo escritorio).
export const Route = createFileRoute('/_app/plans')({
  staticData: { title: 'Metas', mobile: false },
  component: PlansPage,
});
