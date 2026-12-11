import { Check } from 'lucide-react';
import type { ThemeAccent } from '@finanzapp/contracts';
import { cn } from 'cn';
import { FormError } from '@/features/movements/forms/fields';
import { Block } from '@/features/resumen/Block';
import { errorMessage } from '@/lib/api/errors';
import { useSaveAppearance } from '@/lib/appearance';
import { ACCENT_IDS, ACCENTS, THEMES, useAppearance, type ThemePreference } from '@/lib/theme';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — Ajustes → Apariencia: modo (claro / oscuro / sistema) y acento de la paleta
// fija. Se aplica al elegir y se guarda en el servidor (lo ve también el teléfono); si no
// se puede guardar, vuelve a lo anterior y lo dice.
// ─────────────────────────────────────────────────────────────────────────

export const MODE_OPTIONS: { value: ThemePreference; label: string }[] = [
  ...(Object.entries(THEMES) as [keyof typeof THEMES, { label: string }][]).map(([value, t]) => ({ value, label: t.label })),
  { value: 'system', label: 'Sistema' },
];

const PILL =
  'inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-lg border px-4 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring';

export function AppearanceSection() {
  const { mode, accent } = useAppearance();
  const save = useSaveAppearance();
  const choose = (patch: { mode?: ThemePreference; accent?: ThemeAccent }) => {
    if (save.isPending) return; // guarda: un cambio a la vez
    save.mutate(patch);
  };

  return (
    <Block title="Apariencia">
      <div className="grid gap-5" aria-busy={save.isPending || undefined}>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm text-muted-foreground">Modo. Se guarda en tu usuario: lo ves igual en el teléfono.</legend>
          <div className="flex flex-wrap gap-2">
            {MODE_OPTIONS.map((o) => (
              <label
                key={o.value}
                className={cn(PILL, mode === o.value ? 'border-transparent bg-primary text-primary-foreground' : 'border-control hover:bg-muted')}
              >
                <input type="radio" name="theme-mode" className="sr-only" checked={mode === o.value} onChange={() => choose({ mode: o.value })} />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm text-muted-foreground">Acento. Cada muestra se ve como quedaría en el modo actual.</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {ACCENT_IDS.map((id) => {
              const selected = accent === id;
              return (
                <label
                  key={id}
                  data-accent={id}
                  className={cn(
                    'flex min-h-11 cursor-pointer flex-col gap-2 rounded-lg border bg-surface p-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                    selected ? 'border-(--accent-fill) shadow-[inset_0_0_0_1px_var(--accent-fill)]' : 'border-control hover:bg-muted',
                  )}
                >
                  <input type="radio" name="theme-accent" className="sr-only" checked={selected} onChange={() => choose({ accent: id })} />
                  <span className="flex items-center gap-2" aria-hidden="true">
                    <span className="inline-flex h-7 min-w-10 items-center justify-center rounded-md bg-(--accent-fill) px-2 text-xs font-semibold text-(--accent-on)">
                      {selected ? <Check className="size-4" /> : 'Aa'}
                    </span>
                    <span className="text-xs font-medium text-(--accent-ink) underline underline-offset-2">Enlace</span>
                  </span>
                  <span className={cn('text-foreground', selected && 'font-semibold')}>{ACCENTS[id].label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <FormError message={save.isError ? `No se guardó la apariencia: ${errorMessage(save.error)}` : null} />
      </div>
    </Block>
  );
}
