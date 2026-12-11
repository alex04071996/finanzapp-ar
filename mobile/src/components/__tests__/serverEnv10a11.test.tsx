// @vitest-environment jsdom
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@/test/render';

// Fase 10a-1.1 — entorno del servidor en el móvil: fila "Servidor" de Ajustes
// (prod, dev, API anterior = "Desconocido", sin conexión = último valor conocido)
// y el valor guardado por servidor del que depende la franja DESARROLLO.

const store = vi.hoisted(() => new Map<string, string>());
vi.mock('expo-secure-store', () => ({
  getItemAsync: (k: string) => Promise.resolve(store.get(k) ?? null),
  setItemAsync: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
  deleteItemAsync: (k: string) => Promise.resolve(void store.delete(k)),
}));

const { ServerInfo } = await import('@/components/settings/ServerInfo');
const { parseEnvironment, serverEnvText } = await import('@/lib/serverEnv');
const { useServerStore, SERVER_ENV_KEY } = await import('@/stores/server.store');

const PROD = 'http://servidor-prod.test:80';
const DEV = 'http://servidor-dev.test:3001';
const live = { live: true, known: true, offline: false };

describe('entorno reportado por el servidor', () => {
  beforeEach(() => {
    store.clear();
    useServerStore.setState({ serverUrl: null, isConfigured: false, environment: null, envKnown: false, envLive: false });
  });

  it('lee environment del health; API anterior o valor desconocido → null', () => {
    expect(parseEnvironment({ status: 'ok', version: '1.19.1', environment: 'prod' })).toBe('prod');
    expect(parseEnvironment({ status: 'ok', version: '1.19.1', environment: 'dev' })).toBe('dev');
    expect(parseEnvironment({ status: 'ok', version: '1.19.0' })).toBeNull();
    expect(parseEnvironment({ environment: 'staging' })).toBeNull();
    expect(parseEnvironment(null)).toBeNull();
  });

  it('Ajustes: URL y entorno tal como lo reporta el servidor', async () => {
    let r = await render(createElement(ServerInfo, { url: PROD, view: { environment: 'prod', ...live } }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain(PROD);
    expect(r.text()).toContain('PRODUCCIÓN');
    expect(r.text()).not.toContain('Último valor');
    await r.unmount();
    r = await render(createElement(ServerInfo, { url: DEV, view: { environment: 'dev', ...live } }));
    expect(r.text()).toContain('DESARROLLO');
    await r.unmount();
  });

  it('Ajustes con la API anterior (sin environment): "Desconocido"', async () => {
    const r = await render(createElement(ServerInfo, { url: PROD, view: { environment: parseEnvironment({ status: 'ok', version: '1.19.0' }), ...live } }));
    expect(r.text()).toContain('Desconocido');
    expect(r.text()).not.toContain('PRODUCCIÓN');
    await r.unmount();
  });

  it('sin conexión: el último valor conocido, marcado como tal', () => {
    expect(serverEnvText({ environment: 'prod', live: false, known: true, offline: true })).toEqual({ label: 'PRODUCCIÓN', note: 'Último valor conocido · sin conexión' });
    expect(serverEnvText({ environment: null, live: false, known: false, offline: true })).toEqual({ label: 'Desconocido', note: 'Sin conexión' });
    expect(serverEnvText({ environment: null, live: false, known: false, offline: false }).note).toBe('Comprobando…');
  });

  it('el valor se guarda por servidor, sobrevive al reinicio y se borra al cambiar de servidor', async () => {
    store.set('finanzapp_server_url', DEV);
    await useServerStore.getState().loadServerUrl();
    await useServerStore.getState().rememberEnvironment(DEV, 'dev');
    await useServerStore.getState().rememberEnvironment(PROD, 'prod'); // otra URL: se ignora
    expect(useServerStore.getState()).toMatchObject({ environment: 'dev', envLive: true });
    useServerStore.getState().markEnvironmentStale();

    // reinicio de la app sin conexión: último conocido (franja DESARROLLO sigue)
    useServerStore.setState({ environment: null, envKnown: false, envLive: false });
    await useServerStore.getState().loadServerUrl();
    expect(useServerStore.getState()).toMatchObject({ serverUrl: DEV, environment: 'dev', envKnown: true, envLive: false });

    await useServerStore.getState().clearServerUrl();
    expect(store.has(SERVER_ENV_KEY)).toBe(false);
    expect(useServerStore.getState()).toMatchObject({ environment: null, envKnown: false });

    // otro servidor con la misma clave guardada de antes: no hereda el entorno
    store.set(SERVER_ENV_KEY, JSON.stringify({ url: DEV, environment: 'dev' }));
    await useServerStore.getState().setServerUrl(PROD);
    expect(useServerStore.getState()).toMatchObject({ environment: null, envKnown: false });
  });
});
