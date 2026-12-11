import { Search } from 'lucide-react';
import { AlertsButton } from './AlertsButton';
import { RecordMovementButton } from './RecordMovementButton';
import { ThemeToggle } from './ThemeToggle';
import { UserMenu } from './UserMenu';

// Fila superior (maqueta): sin franja propia, dentro del área de contenido.
// Búsqueda de 44px (hasta 420px), botón primario y botones de icono de 44px
// con borde. La búsqueda real llega con los movimientos (3c).
export function Topbar() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <form role="search" className="relative flex min-w-56 flex-[0_1_420px] items-center" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="global-search" className="sr-only">
          Buscar
        </label>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-4.5 text-muted-foreground" />
        <input
          id="global-search"
          type="search"
          placeholder="Buscar movimientos, tarjetas, cuentas…"
          className="h-11 w-full rounded-control border border-border bg-surface pr-3.5 pl-10 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </form>
      <div className="grow" />
      <RecordMovementButton />
      <AlertsButton />
      <ThemeToggle />
      <UserMenu />
    </div>
  );
}
