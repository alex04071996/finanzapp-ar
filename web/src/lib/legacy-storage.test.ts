import { describe, expect, it } from 'vitest';
import { cleanLegacyStorage } from './legacy-storage';

describe('limpieza de restos de Expo web (Fase 3d)', () => {
  it('borra el refresh token y el tema de Expo; conserva fz-theme', () => {
    localStorage.setItem('finanzapp_refresh_token', 'viejo');
    localStorage.setItem('finanzapp_theme', 'dark');
    localStorage.setItem('fz-theme', 'light');
    cleanLegacyStorage();
    expect(localStorage.getItem('finanzapp_refresh_token')).toBeNull();
    expect(localStorage.getItem('finanzapp_theme')).toBeNull();
    expect(localStorage.getItem('fz-theme')).toBe('light');
  });

  it('no falla si el almacenamiento lanza', () => {
    expect(() =>
      cleanLegacyStorage({
        removeItem: () => {
          throw new Error('bloqueado');
        },
      }),
    ).not.toThrow();
  });
});
