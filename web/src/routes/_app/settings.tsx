import { createFileRoute } from '@tanstack/react-router';
import { SettingsPage } from '@/features/settings/SettingsPage';

// Fase 3c-4: perfil, contraseña, preguntas, instancia, tema, confirmación de
// contraseña y códigos de invitación.
export const Route = createFileRoute('/_app/settings')({
  staticData: { title: 'Ajustes', mobile: false },
  component: SettingsPage,
});
