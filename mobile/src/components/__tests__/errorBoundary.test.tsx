// @vitest-environment jsdom
import { Component, createElement, type ReactNode } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render } from '@/test/render';

// Fix C1 — error boundary en la raíz y en cada pantalla: "Algo salió mal" con
// "Volver al inicio", el error se guarda (sin datos) y la app no se cierra.

const m = vi.hoisted(() => ({ record: vi.fn(async () => {}), replace: vi.fn(), segments: ['(app)', 'settings'] }));
vi.mock('expo-router', () => ({ useSegments: () => m.segments, router: { replace: m.replace } }));
vi.mock('@/lib/errorReporting', () => ({ recordClientError: m.record, appVersion: () => '1.8.1' }));

import { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';
import { AppVersionCard } from '@/components/settings/AppVersionCard';

// Igual que el `Try` de expo-router: si un hijo lanza, dibuja ErrorBoundary.
class Try extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error
      ? createElement(ErrorBoundary, { error: this.state.error, retry: async () => this.setState({ error: undefined }) })
      : this.props.children;
  }
}

afterEach(() => vi.clearAllMocks());

describe('ErrorBoundary', () => {
  it('muestra "Algo salió mal", guarda el error con la pantalla y vuelve al inicio', async () => {
    const error = new Error('boom');
    const r = await render(createElement(ErrorBoundary, { error, retry: async () => {} }));
    expect(r.text()).toContain('Algo salió mal');
    expect(m.record).toHaveBeenCalledWith(error, { screen: '(app)/settings', source: 'boundary', fatal: false });
    (Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent === 'Volver al inicio') as HTMLButtonElement).click();
    expect(m.replace).toHaveBeenCalledWith('/');
    await r.unmount();
  });

  it('error de prueba: 7 toques en la versión → botón → la pantalla atrapa el error (no se cierra)', async () => {
    const r = await render(createElement(Try, null, createElement(AppVersionCard)));
    const version = () => r.container.querySelector('[aria-label="Versión 1.8.1"]') as HTMLButtonElement;
    for (let i = 0; i < 6; i++) version().click();
    await flush();
    expect(r.text()).not.toContain('Provocar error de prueba');
    version().click();
    await flush();
    (Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent === 'Provocar error de prueba') as HTMLButtonElement).click();
    await flush();
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Algo salió mal');
    const [err] = m.record.mock.calls[0] as unknown as [Error];
    expect(err.name).toBe('ErrorDePrueba');
    await r.unmount();
  });
});

describe('cada ruta exporta el ErrorBoundary', () => {
  it('app/**/*.tsx (incluida la raíz)', () => {
    const appDir = path.resolve(__dirname, '../../../app');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (f.endsWith('.tsx')) files.push(p);
      }
    };
    walk(appDir);
    expect(files.length).toBeGreaterThan(40);
    const missing = files.filter(
      (f) => !fs.readFileSync(f, 'utf8').includes("export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';"),
    );
    expect(missing.map((f) => path.relative(appDir, f))).toEqual([]);
  });
});
