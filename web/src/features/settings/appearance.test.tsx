import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppearancePreference } from '@finanzapp/contracts';

// jsdom no trae matchMedia; theme.ts se suscribe al cargar.
vi.hoisted(() => {
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {} })) as never;
});

import { configureClient, setAccessToken } from '@/lib/api/client';
import { useAppearanceSync } from '@/lib/appearance';
import { ACCENT_IDS, ACCENTS, applyServerAppearance, getAppearance, setLocalAppearance } from '@/lib/theme';
import { AppearanceSection } from './AppearanceSection';

// Fase 12-2 — Ajustes → Apariencia: modo y cuadrícula de 12 acentos; se aplica al elegir, se
// guarda en el servidor con el estado completo y, si falla, vuelve a lo anterior.

const root = document.documentElement;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

function mount(opts: { fail?: boolean; server?: AppearancePreference } = {}) {
  const puts: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as AppearancePreference;
        puts.push(body);
        if (opts.fail) return json({ statusCode: 500, code: 'INTERNAL', message: 'Sin servidor', error: 'x' }, 500);
        return json({ ...body, updated_at: '2026-12-03T22:00:00.000Z' });
      }
      return json(opts.server ?? { mode: 'system', accent: 'indigo', updated_at: null });
    }),
  );
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  function Synced() {
    useAppearanceSync();
    return <AppearanceSection />;
  }
  render(
    <QueryClientProvider client={qc}>
      <Synced />
    </QueryClientProvider>,
  );
  return puts;
}

beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    /* sin almacenamiento */
  }
  setLocalAppearance({ mode: 'light', accent: 'indigo' });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Ajustes → Apariencia', () => {
  it('muestra los 3 modos y los 12 acentos como radios, con el actual marcado', () => {
    mount();
    expect(screen.getAllByRole('radio', { name: /Claro|Oscuro|Sistema/ })).toHaveLength(3);
    const accents = ACCENT_IDS.map((id) => screen.getByRole('radio', { name: ACCENTS[id].label }));
    expect(accents).toHaveLength(12);
    expect((screen.getByRole('radio', { name: 'Índigo' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: 'Claro' }) as HTMLInputElement).checked).toBe(true);
  });

  it('elegir un acento lo aplica al instante y guarda el estado completo', async () => {
    const user = userEvent.setup();
    const puts = mount();
    await user.click(screen.getByRole('radio', { name: 'Turquesa' }));
    expect(root.getAttribute('data-accent')).toBe('teal');
    await waitFor(() => expect(puts).toEqual([{ mode: 'light', accent: 'teal' }]));
    await user.click(screen.getByRole('radio', { name: 'Oscuro' }));
    await waitFor(() => expect(puts.at(-1)).toEqual({ mode: 'dark', accent: 'teal' }));
    expect([root.getAttribute('data-theme'), root.getAttribute('data-scheme')]).toEqual(['dark', 'dark']);
    expect([localStorage.getItem('fz-theme'), localStorage.getItem('fz-accent')]).toEqual(['dark', 'teal']);
  });

  it('si no se puede guardar, vuelve a lo anterior y lo dice', async () => {
    const user = userEvent.setup();
    mount({ fail: true });
    await user.click(screen.getByRole('radio', { name: 'Grafito' }));
    expect(await screen.findByText(/No se guardó la apariencia/)).toBeTruthy();
    expect(root.getAttribute('data-accent')).toBe('indigo');
    expect(getAppearance()).toEqual({ mode: 'light', accent: 'indigo' });
  });

  it('lo guardado en el servidor (p. ej. desde el teléfono) se aplica; sin guardar nunca, manda lo local', async () => {
    mount({ server: { mode: 'dark', accent: 'amber', updated_at: '2026-12-03T20:00:00.000Z' } });
    await waitFor(() => expect(root.getAttribute('data-accent')).toBe('amber'));
    expect(root.getAttribute('data-theme')).toBe('dark');
    act(() => applyServerAppearance({ mode: 'light', accent: 'rose', updated_at: null }));
    expect(getAppearance()).toEqual({ mode: 'dark', accent: 'amber' });
  });
});
