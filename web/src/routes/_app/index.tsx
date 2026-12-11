import { createFileRoute } from '@tanstack/react-router';
import { ResumenPage } from '@/features/resumen/ResumenPage';

export const Route = createFileRoute('/_app/')({
  staticData: { title: 'Resumen', mobile: true },
  component: ResumenPage,
});
