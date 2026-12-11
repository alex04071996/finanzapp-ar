import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/lib/api/client';
import { DevBanner } from '@/components/layout/DevBanner';
import { parseEnvironment, readLastKnown, resolveServerInfo, writeLastKnown } from '@/lib/server-env';
import { ServerSection } from './ServerSection';

// Fase 10a-1.1 — "Servidor" en Ajustes y franja DESARROLLO según el environment
// que reporta /api/health (no la URL ni el build).

const ORIGIN = window.location.origin;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(health: (() => Promise<Response>) | object) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      calls.push(url);
      return typeof health === 'function'
        ? (health as () => Promise<Response>)()
        : Promise.resolve(new Response(JSON.stringify(health), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }),
  );
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <DevBanner />
      <ServerSection />
    </QueryClientProvider>,
  );
  return calls;
}

describe('entorno del servidor (web)', () => {
  it('prod: URL y PRODUCCIÓN; sin franja', async () => {
    const calls = mount({ status: 'ok', version: '1.19.1', environment: 'prod' });
    expect(await screen.findByText('PRODUCCIÓN')).toBeTruthy();
    expect(screen.getByText(ORIGIN)).toBeTruthy();
    expect(screen.queryByRole('note', { name: 'Entorno de desarrollo' })).toBeNull();
    expect(calls).toEqual(['/api/health']);
    expect(readLastKnown(ORIGIN)).toEqual({ url: ORIGIN, environment: 'prod' });
  });

  it('dev: DESARROLLO y la franja', async () => {
    mount({ status: 'ok', version: 'dev', environment: 'dev' });
    expect(await screen.findByText('DESARROLLO')).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Entorno de desarrollo' })).toBeTruthy();
  });

  it('API anterior (sin environment): "Desconocido" y sin franja', async () => {
    mount({ status: 'ok', version: '1.19.0' });
    expect(await screen.findByText('Desconocido')).toBeTruthy();
    expect(screen.queryByRole('note', { name: 'Entorno de desarrollo' })).toBeNull();
  });

  it('sin conexión: el último valor conocido, marcado como tal (la franja sigue en dev)', async () => {
    writeLastKnown(ORIGIN, 'dev');
    mount(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await screen.findByText(/Último valor conocido · sin conexión/)).toBeTruthy();
    expect(screen.getByText('DESARROLLO')).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Entorno de desarrollo' })).toBeTruthy();
  });

  it('sin conexión y sin valor guardado: "Desconocido (Sin conexión)"', async () => {
    mount(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await screen.findByText(/Sin conexión/)).toBeTruthy();
    expect(screen.getByText('Desconocido')).toBeTruthy();
  });

  it('un refetch fallido con datos previos muestra el último conocido, no la respuesta vieja', () => {
    writeLastKnown(ORIGIN, 'prod');
    const info = resolveServerInfo(ORIGIN, { data: { status: 'ok', version: '1.19.1', environment: 'prod' }, isError: true }, readLastKnown(ORIGIN));
    expect(info).toEqual({ url: ORIGIN, environment: 'prod', source: 'last-known', offline: true });
  });

  it('el último conocido es por URL y tolera basura', () => {
    writeLastKnown('http://otro', 'dev');
    expect(readLastKnown(ORIGIN)).toBeNull();
    localStorage.setItem('finanzapp.server-env', '{no-json');
    expect(readLastKnown(ORIGIN)).toBeNull();
    expect(parseEnvironment({ environment: 'production' })).toBeNull();
  });
});
