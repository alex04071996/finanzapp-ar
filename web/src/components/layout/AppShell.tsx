import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useMatches } from '@tanstack/react-router';
import { ArrowLeftRight, LayoutDashboard, MonitorSmartphone, TriangleAlert } from 'lucide-react';
import { useIsDesktop } from '@/hooks/use-media-query';
import { useAppearanceSync } from '@/lib/appearance';
import { configQuery } from '@/lib/queries';
import { AlertsButton } from './AlertsButton';
import { Logo } from './Logo';
import { RecordMovementButton } from './RecordMovementButton';
import { Sidebar } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { Topbar } from './Topbar';
import { UserMenu } from './UserMenu';

// Aviso de contraseña por defecto (Fase 3c-4: se cambia en Ajustes, en escritorio).
function DefaultPasswordNotice() {
  const { data } = useQuery(configQuery());
  if (!data?.password_is_default) return null;
  return (
    <div role="alert" className="mb-6 flex items-start gap-3 rounded-card border border-warning/40 bg-surface p-4 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <p className="text-foreground">
        Tu contraseña es la predeterminada.{' '}
        <Link to="/settings" className="font-medium text-link underline">
          Cámbiala en Ajustes
        </Link>{' '}
        (o desde la app móvil).
      </p>
    </div>
  );
}

// Escritorio (maqueta): menú lateral + área de contenido con la fila superior
// dentro (padding 20/32/40, separación 24).
function DesktopShell() {
  return (
    <div className="flex min-h-0 flex-1">
      <Sidebar />
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-6 px-8 pt-5 pb-10">
          <Topbar />
          <main id="contenido" className="flex flex-col gap-6">
            <DefaultPasswordNotice />
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

// < 768 px: sin menú lateral. Acceso a Resumen, registrar movimiento y
// últimos movimientos; el resto de rutas muestra "Disponible en escritorio".
function MobileShell() {
  const matches = useMatches();
  const leaf = matches[matches.length - 1];
  const availableOnMobile = leaf?.staticData.mobile === true;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-2 border-b border-border bg-surface px-4">
        <Link to="/" aria-label="FinanzApp — Resumen" className="inline-flex min-h-11 items-center rounded-small">
          <Logo />
        </Link>
        <div className="ml-auto flex items-center gap-1.5">
          <AlertsButton />
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>
      <nav aria-label="Principal" className="flex items-center gap-2 border-b border-border bg-surface px-4 py-2">
        <Link
          to="/"
          activeOptions={{ exact: true }}
          activeProps={{ className: 'bg-muted text-foreground', 'aria-current': 'page' }}
          inactiveProps={{ className: 'text-muted-foreground' }}
          className="flex min-h-11 items-center gap-1.5 rounded-small px-3 text-sm font-medium"
        >
          <LayoutDashboard className="size-4" aria-hidden="true" />
          Resumen
        </Link>
        <Link
          to="/movements"
          activeProps={{ className: 'bg-muted text-foreground', 'aria-current': 'page' }}
          inactiveProps={{ className: 'text-muted-foreground' }}
          className="flex min-h-11 items-center gap-1.5 rounded-small px-3 text-sm font-medium"
        >
          <ArrowLeftRight className="size-4" aria-hidden="true" />
          Movimientos
        </Link>
        <div className="ml-auto">
          <RecordMovementButton compact />
        </div>
      </nav>
      {/* Región con scroll propio: enfocable con teclado (axe scrollable-region-focusable). */}
      <main id="contenido" tabIndex={0} aria-label="Contenido" className="flex-1 overflow-y-auto px-4 py-5 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
        <DefaultPasswordNotice />
        {availableOnMobile ? (
          <Outlet />
        ) : (
          <div className="mt-10 flex flex-col items-center gap-3 text-center">
            <MonitorSmartphone className="size-10 text-muted-foreground" aria-hidden="true" />
            <h1 className="font-display text-lg font-semibold text-foreground">Disponible en escritorio o en la app</h1>
            <p className="max-w-xs text-sm text-muted-foreground">
              Esta sección necesita una pantalla más amplia. Ábrela desde una computadora o desde la
              app móvil.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

export function AppShell() {
  useAppearanceSync(); // Fase 12-2: modo y acento guardados en el usuario
  return useIsDesktop() ? <DesktopShell /> : <MobileShell />;
}
