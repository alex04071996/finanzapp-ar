import { createRootRouteWithContext, Link, Outlet } from '@tanstack/react-router';
import { ReauthDialog } from '@/components/auth/ReauthDialog';
import { DevBanner } from '@/components/layout/DevBanner';
import type { RouterContext } from '@/router-types';

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFound,
});

function RootLayout() {
  return (
    <div className="flex h-dvh flex-col">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-small focus:bg-surface focus:px-3 focus:py-2 focus:text-sm"
      >
        Saltar al contenido
      </a>
      <DevBanner />
      <Outlet />
      {/* Portal del modal de confirmación de contraseña (siempre montado). */}
      <ReauthDialog />
    </div>
  );
}

function NotFound() {
  return (
    <main id="contenido" className="grid flex-1 place-items-center p-8 text-center">
      <div>
        <h1 className="text-2xl font-semibold">Página no encontrada</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          <Link to="/" className="text-link underline-offset-4 hover:underline">
            Volver al resumen
          </Link>
        </p>
      </div>
    </main>
  );
}
