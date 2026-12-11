import { createFileRoute } from '@tanstack/react-router';
import { ProjectionPage, parseProjectionSearch } from '@/features/projection/ProjectionPage';

// Fase 8b-2: proyección de flujo, prioridad de metas y simulador (solo escritorio).
export const Route = createFileRoute('/_app/projection')({
  staticData: { title: 'Proyección', mobile: false },
  validateSearch: parseProjectionSearch,
  component: Page,
});

function Page() {
  return <ProjectionPage search={Route.useSearch()} />;
}
