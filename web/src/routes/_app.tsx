import { createFileRoute, redirect } from '@tanstack/react-router';
import { AppShell } from '@/components/layout/AppShell';
import { ensureSession, getSession } from '@/lib/auth/session';

// Layout protegido: al cargar la página resuelve la sesión con la cookie
// HttpOnly (POST /api/auth/refresh); sin sesión → /login?redirect=…
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ location }) => {
    await ensureSession();
    if (getSession().status !== 'authenticated') {
      throw redirect({ to: '/login', search: { redirect: location.href } });
    }
  },
  component: AppShell,
});
