import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void store.set(k, v),
}));

import { useThemeStore } from '@/stores/theme.store';

// Fase 12-2 — la apariencia del usuario (paquete) manda sobre la caché local; mientras nunca
// se haya guardado (`updated_at` null) se respeta el modo local previo. Sin conexión rige la
// última conocida (SecureStore).
describe('tema del teléfono', () => {
  beforeEach(() => {
    store.clear();
    useThemeStore.setState({ preference: 'system', accent: 'indigo', isLoading: true });
  });

  it('carga la última preferencia conocida; valores desconocidos → sistema + índigo', async () => {
    store.set('finanzapp_theme', 'dark');
    store.set('finanzapp_accent', 'teal');
    await useThemeStore.getState().loadPreference();
    expect(useThemeStore.getState()).toMatchObject({ preference: 'dark', accent: 'teal', isLoading: false });
    store.set('finanzapp_theme', 'sepia');
    store.set('finanzapp_accent', 'red');
    await useThemeStore.getState().loadPreference();
    expect(useThemeStore.getState()).toMatchObject({ preference: 'system', accent: 'indigo' });
  });

  it('nunca guardada en el servidor → se respeta el modo local; guardada → manda y se cachea', async () => {
    await useThemeStore.getState().setLocal({ preference: 'dark' });
    await useThemeStore.getState().applyServer({ mode: 'system', accent: 'indigo', updated_at: null });
    expect(useThemeStore.getState().preference).toBe('dark');
    await useThemeStore.getState().applyServer({ mode: 'light', accent: 'amber', updated_at: '2026-12-03T22:00:00.000Z' });
    expect(useThemeStore.getState()).toMatchObject({ preference: 'light', accent: 'amber' });
    expect([store.get('finanzapp_theme'), store.get('finanzapp_accent')]).toEqual(['light', 'amber']);
  });
});
