import { Monitor, Moon, Sun } from 'lucide-react';
import { iconButton } from './icon-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { resolveTheme, THEMES, useThemePreference, type ThemePreference } from '@/lib/theme';
import { useSaveAppearance } from '@/lib/appearance';

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: THEMES.light.label, icon: Sun },
  { value: 'dark', label: THEMES.dark.label, icon: Moon },
  { value: 'system', label: 'Sistema', icon: Monitor },
];

export function ThemeToggle() {
  const pref = useThemePreference();
  const save = useSaveAppearance(); // Fase 12-2: se guarda en el usuario (si falla, se revierte)
  const resolved = resolveTheme(pref);
  const Icon = pref === 'system' ? Monitor : resolved === 'dark' ? Moon : Sun;
  const current = OPTIONS.find((o) => o.value === pref)?.label ?? 'Sistema';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={iconButton} aria-label={`Tema: ${current}. Cambiar tema`}>
          <Icon className="size-5" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel>Tema</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={pref}
          onValueChange={(v) => {
            if (!save.isPending) save.mutate({ mode: v as ThemePreference });
          }}
        >
          {OPTIONS.map(({ value, label, icon: OptIcon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <OptIcon aria-hidden="true" />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
