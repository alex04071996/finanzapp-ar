import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { Settings } from 'lucide-react';
import { Logo } from './Logo';
import { NAV_GROUPS, type NavItem } from './nav';

// Menú lateral (docs/design/dashboard-resumen.dc.html): ítems 14px con icono de
// 18px, padding 10/12, radio 8. Normal en --nav-text; hover --nav-active;
// ACTIVO índigo (--nav-item-active-bg) con texto blanco 600. Etiquetas de grupo
// y entradas "Pronto" en --nav-text-muted.
const itemBase = 'flex items-center gap-3 rounded-small px-3 py-2.5 text-sm';

function NavEntry({ item }: { item: NavItem }) {
  const Icon = item.icon;
  if ('soon' in item) {
    // Sin ruta activa: texto, no un enlace ni un botón (no es interactivo).
    return (
      <li>
        <span className={`${itemBase} cursor-default text-nav-text-muted`}>
          <Icon className="size-4.5" aria-hidden="true" />
          <span className="flex-1">{item.label}</span>
          <span className="rounded-full border border-nav-text-muted px-2 py-0.5 text-[0.6875rem]">Pronto</span>
        </span>
      </li>
    );
  }
  return (
    <li>
      <Link
        to={item.to}
        activeOptions={{ exact: item.to === '/' }}
        activeProps={{
          className: 'bg-(--nav-item-active-bg) font-semibold text-(--nav-item-active-fg)',
          'aria-current': 'page',
        }}
        inactiveProps={{ className: 'text-sidebar-foreground hover:bg-sidebar-accent' }}
        className={itemBase}
      >
        <Icon className="size-4.5" aria-hidden="true" />
        {item.label}
      </Link>
    </li>
  );
}

// Etiqueta de grupo como texto (no un encabezado que preceda al h1 de la
// página); la lista queda nombrada con aria-labelledby.
function NavGroupBlock({ group }: { group: (typeof NAV_GROUPS)[number] }) {
  const id = useId();
  return (
    <div>
      {group.label && (
        <p id={id} className="px-3 pt-4.5 pb-1.5 text-[0.6875rem] font-semibold tracking-[0.08em] text-nav-text-muted uppercase">
          {group.label}
        </p>
      )}
      <ul className="flex flex-col gap-1" aria-labelledby={group.label ? id : undefined}>
        {group.items.map((item) => (
          <NavEntry key={item.label} item={item} />
        ))}
      </ul>
    </div>
  );
}

export function Sidebar() {
  return (
    <aside className="flex [--ring:var(--sidebar-ring)] w-(--nav-width) shrink-0 flex-col bg-sidebar px-3.5 py-5 text-sidebar-foreground">
      <div className="px-2 pt-1 pb-5">
        <Link to="/" aria-label="FinanzApp — Resumen" className="inline-flex rounded-small">
          <Logo onDark />
        </Link>
      </div>
      <nav aria-label="Navegación principal" className="flex flex-1 flex-col overflow-y-auto">
        {NAV_GROUPS.map((group, i) => (
          <NavGroupBlock key={group.label ?? i} group={group} />
        ))}
        <div className="min-h-6 grow" />
        <ul>
          <NavEntry item={{ label: 'Ajustes', icon: Settings, to: '/settings' }} />
        </ul>
      </nav>
    </aside>
  );
}
