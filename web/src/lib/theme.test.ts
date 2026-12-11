// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// jsdom no trae matchMedia; theme.ts se suscribe al cargar.
vi.hoisted(() => {
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {} })) as never;
});

import { ACCENT_IDS, ACCENT_STORAGE_KEY, THEMES, THEME_STORAGE_KEY } from './theme';

// public/theme-init.js (resuelve tema y acento ANTES de pintar) replica THEMES y ACCENTS
// de theme.ts: estas pruebas evitan que se desincronicen y verifican su comportamiento.
const src = readFileSync(resolve(process.cwd(), 'public/theme-init.js'), 'utf8'); // cwd = web/

function run(stored: Record<string, string | null>, systemDark = false, throws = false) {
  const root = document.documentElement;
  for (const a of ['data-theme', 'data-scheme', 'data-accent']) root.removeAttribute(a);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation((k: string) => {
    if (throws) throw new Error('bloqueado');
    return stored[k] ?? null;
  });
  window.matchMedia = vi.fn().mockReturnValue({ matches: systemDark }) as never;
  new Function(src)();
  return [root.getAttribute('data-theme'), root.getAttribute('data-scheme'), root.getAttribute('data-accent')];
}

describe('public/theme-init.js', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it('THEME_SCHEMES y ACCENTS coinciden con theme.ts', () => {
    const schemes = src.match(/var THEME_SCHEMES = (\{[^}]*\});/)![1]!;
    expect(JSON.parse(schemes.replace(/(\w+):/g, '"$1":').replace(/'/g, '"'))).toEqual(
      Object.fromEntries(Object.entries(THEMES).map(([k, v]) => [k, v.scheme])),
    );
    const accents = src.match(/var ACCENTS = (\[[^\]]*\]);/)![1]!;
    expect(JSON.parse(accents.replace(/'/g, '"'))).toEqual(ACCENT_IDS);
  });

  it('usa las mismas claves de almacenamiento', () => {
    expect(src).toContain(`localStorage.getItem('${THEME_STORAGE_KEY}')`);
    expect(src).toContain(`localStorage.getItem('${ACCENT_STORAGE_KEY}')`);
  });

  it('aplica modo y acento guardados; sistema sigue al SO', () => {
    expect(run({ 'fz-theme': 'dark', 'fz-accent': 'teal' })).toEqual(['dark', 'dark', 'teal']);
    expect(run({ 'fz-theme': 'system', 'fz-accent': 'amber' }, true)).toEqual(['dark', 'dark', 'amber']);
    expect(run({}, false)).toEqual(['light', 'light', 'indigo']);
  });

  it('valores desconocidos o almacenamiento bloqueado → sistema + índigo', () => {
    expect(run({ 'fz-theme': 'sepia', 'fz-accent': 'red' }, false)).toEqual(['light', 'light', 'indigo']);
    expect(run({ 'fz-theme': '__proto__', 'fz-accent': 'toString' }, true)).toEqual(['dark', 'dark', 'indigo']);
    expect(run({}, true, true)).toEqual(['dark', 'dark', 'indigo']);
  });
});
