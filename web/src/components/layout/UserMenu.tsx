import { Link, useNavigate } from '@tanstack/react-router';
import { LogOut, Settings } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { logout, useSession } from '@/lib/auth/session';
import { queryClient } from '@/lib/query';

function initials(name: string): string {
  return name.trim().charAt(0).toUpperCase();
}

export function UserMenu() {
  const { user } = useSession();
  const navigate = useNavigate();
  const display = user?.full_name || user?.username || '';

  async function onLogout() {
    await logout();
    queryClient.clear();
    await navigate({ to: '/login' });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Cuenta de ${display}. Abrir menú`}
          className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-(--avatar-bg) text-sm font-bold text-(--avatar-fg)"
        >
          <span aria-hidden="true">{display ? initials(display) : '?'}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="truncate">
          <span className="block text-sm font-medium text-foreground">{display}</span>
          {user?.email && (
            <span className="block truncate text-xs font-normal text-muted-foreground">
              {user.email}
            </span>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <Settings aria-hidden="true" />
            Ajustes
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void onLogout()}>
          <LogOut aria-hidden="true" />
          Cerrar sesión
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
