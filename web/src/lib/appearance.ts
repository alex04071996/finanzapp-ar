import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppearancePreference } from '@finanzapp/contracts';
import { preferencesApi } from './api/endpoints';
import { appearanceQuery } from './queries';
import { applyServerAppearance, getAppearance, setLocalAppearance, type Appearance } from './theme';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — apariencia por usuario. El servidor es la fuente; localStorage solo
// caché para pintar sin destello (public/theme-init.js).
// ─────────────────────────────────────────────────────────────────────────

/** En la app con sesión: aplica lo guardado en el servidor (y lo que cambie el teléfono). */
export function useAppearanceSync(): void {
  const { data } = useQuery(appearanceQuery());
  useEffect(() => {
    if (data) applyServerAppearance(data);
  }, [data]);
}

/**
 * Cambiar modo o acento: se aplica al instante, se guarda en el servidor (estado completo,
 * así el otro cliente ve ambos) y, si falla, se revierte (el error queda en la mutación).
 */
export function useSaveAppearance() {
  const qc = useQueryClient();
  const key = appearanceQuery().queryKey;
  return useMutation<AppearancePreference, Error, Partial<Appearance>, { prev: Appearance }>({
    mutationFn: (patch) => preferencesApi.updateAppearance({ ...getAppearance(), ...patch }),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = getAppearance();
      setLocalAppearance(patch);
      return { prev };
    },
    onError: (_e, _patch, ctx) => {
      if (ctx) setLocalAppearance(ctx.prev);
    },
    onSuccess: (saved) => {
      qc.setQueryData(key, saved);
      applyServerAppearance(saved);
    },
  });
}
