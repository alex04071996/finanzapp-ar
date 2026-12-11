// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACCENT_IDS } from '../lib/theme';

// Verificación automática de contraste WCAG (≥ 4.5:1 texto normal) de los
// tokens de src/styles/tokens.css en TODOS los temas y, desde la 12-2, con CADA acento. Si alguien cambia un
// token (o añade un tema) y rompe el contraste, esta prueba falla.

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function declarations(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

function blockFor(selectorRe: RegExp): Record<string, string> {
  const m = css.match(selectorRe);
  if (!m) throw new Error(`Bloque no encontrado: ${selectorRe}`);
  return declarations(m[1]!);
}

const primitives = blockFor(/\/\* ═+ 1\. PRIMITIVOS[\s\S]*?:root\s*\{([\s\S]*?)\}/);
const themes: Record<string, Record<string, string>> = {
  light: blockFor(/\[data-theme='light'\]\s*\{([\s\S]*?)\}/),
  dark: blockFor(/\[data-theme='dark'\]\s*\{([\s\S]*?)\}/),
};
const components = blockFor(/\/\* ═+ 3\. COMPONENTE[\s\S]*?:root\s*\{([\s\S]*?)\}/);

// Fase 12-2 — acentos: valores por omisión (sin data-accent) + un bloque claro y uno oscuro
// por ThemeAccent. El alcance de (tema, acento) se arma como lo resuelve el navegador.
const accentDefault = {
  light: blockFor(/\/\* ═+ 2b\. ACENTOS[\s\S]*?:root\s*\{([\s\S]*?)\}/),
  dark: blockFor(/\/\* ═+ 2b\. ACENTOS[\s\S]*?\n\[data-scheme='dark'\]\s*\{([\s\S]*?)\}/),
};
const accentLight = Object.fromEntries([...css.matchAll(/^\[data-accent='(\w+)'\] \{([\s\S]*?)\}/gm)].map((m) => [m[1]!, declarations(m[2]!)]));
const accentDark = Object.fromEntries(
  [...css.matchAll(/^\[data-scheme='dark'\]\[data-accent='(\w+)'\],\n\[data-scheme='dark'\] \[data-accent='\1'\] \{([\s\S]*?)\}/gm)].map((m) => [m[1]!, declarations(m[2]!)]),
);
const SCHEME = { light: 'light', dark: 'dark' } as const;

function scopeFor(theme: keyof typeof themes, accent: string): Record<string, string> {
  const dark = SCHEME[theme as keyof typeof SCHEME] === 'dark';
  return {
    ...accentDefault.light,
    ...(dark ? accentDefault.dark : {}),
    ...accentLight[accent],
    ...(dark ? accentDark[accent] : {}),
    ...themes[theme],
    ...components,
  };
}

function resolve(value: string, scope: Record<string, string>, depth = 0): string {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (!ref) return value;
  if (depth > 10) throw new Error(`Referencia circular en ${value}`);
  const next = scope[ref[1]!] ?? primitives[ref[1]!];
  if (!next) throw new Error(`Token sin definir: ${ref[1]}`);
  return resolve(next, scope, depth + 1);
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
const ratio = (fg: string, bg: string, scope: Record<string, string>) => contrast(resolve(`var(${fg})`, scope), resolve(`var(${bg})`, scope));

const BACKGROUNDS = ['--bg', '--surface', '--surface-2'];

// Pares texto/fondo que la UI usa. (Excluido a propósito: --primary como color
// de TEXTO y --nav-text-muted sobre --nav-active — ver reglas en tokens.css.)
const TEXT_ON_BACKGROUNDS: [string, string[]][] = [
  ['--text', BACKGROUNDS],
  ['--text-muted', BACKGROUNDS],
  ['--link', BACKGROUNDS],
  ['--positive', BACKGROUNDS],
  ['--negative', BACKGROUNDS],
  ['--warning', BACKGROUNDS],
  ['--primary-fg', ['--primary']],
  ['--bg', ['--negative']], // contador de alertas (text-background sobre bg-destructive)
  ['--nav-text', ['--nav-bg', '--nav-active']],
  ['--nav-text-muted', ['--nav-bg']],
  ['--nav-item-active-fg', ['--nav-item-active-bg']], // ítem activo del menú (acento)
];

describe('acentos definidos', () => {
  it('cada ThemeAccent (contracts) tiene su bloque claro y oscuro, en el orden de Ajustes', () => {
    expect(Object.keys(accentLight)).toEqual(ACCENT_IDS);
    expect(Object.keys(accentDark)).toEqual(ACCENT_IDS);
    expect(ACCENT_IDS.length).toBeGreaterThanOrEqual(10);
    expect(ACCENT_IDS[0]).toBe('indigo');
  });
  it('cada bloque define todos los tokens del acento', () => {
    for (const id of ACCENT_IDS) {
      expect(Object.keys(accentLight[id]!).sort()).toEqual(Object.keys(accentDefault.light).sort());
      expect(Object.keys(accentDark[id]!).sort()).toEqual(Object.keys(accentDefault.dark).sort());
    }
  });
  it('sin data-accent rige índigo (mismos valores)', () => {
    for (const t of ['light', 'dark'] as const) {
      const none = { ...accentDefault.light, ...(t === 'dark' ? accentDefault.dark : {}) };
      const indigo = scopeFor(t, 'indigo');
      for (const k of Object.keys(none)) expect(resolve(`var(${k})`, none)).toBe(resolve(`var(${k})`, indigo));
    }
  });
});

describe.each(Object.keys(themes).flatMap((t) => ACCENT_IDS.map((a) => [t, a] as const)))('tema "%s" con acento "%s"', (theme, accent) => {
  const scope = scopeFor(theme, accent);
  for (const [fg, bgs] of TEXT_ON_BACKGROUNDS) {
    for (const bg of bgs) {
      it(`${fg} sobre ${bg} ≥ 4.5:1`, () => {
        expect(ratio(fg, bg, scope)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
  it('texto sobre el botón de acento ≥ 4.5:1 (blanco u oscuro)', () => {
    expect(ratio('--accent-on', '--accent-fill', scope)).toBeGreaterThanOrEqual(4.5);
  });
  it('acento como texto ≥ 4.5:1 sobre fondo, superficie y superficie 2', () => {
    for (const bg of BACKGROUNDS) expect(ratio('--accent-ink', bg, scope)).toBeGreaterThanOrEqual(4.5);
  });
  it('anillo de foco y bordes de acento ≥ 3:1 sobre fondo, superficie y superficie 2', () => {
    for (const bg of BACKGROUNDS) {
      expect(ratio('--focus-ring', bg, scope)).toBeGreaterThanOrEqual(3);
      expect(ratio('--accent-fill', bg, scope)).toBeGreaterThanOrEqual(3);
    }
  });
  it('foco dentro del menú lateral ≥ 3:1', () => {
    expect(ratio('--nav-focus-ring', '--nav-bg', scope)).toBeGreaterThanOrEqual(3);
  });
});

// Fase 12-3 — bordes de controles de formulario (inputs, selects, casillas, opciones, pista
// apagada del switch) ≥ 3:1 contra fondo, superficie y superficie 2 (WCAG 1.4.11). Los bordes
// de tarjetas (--border) son decorativos (maqueta) y no entran.
describe.each(Object.keys(themes))('bordes de controles del tema "%s"', (theme) => {
  it('--control-border ≥ 3:1 sobre fondo, superficie y superficie 2', () => {
    const scope = scopeFor(theme, 'indigo');
    for (const bg of BACKGROUNDS) expect(ratio('--control-border', bg, scope)).toBeGreaterThanOrEqual(3);
  });
});

// Fase 7a-2 / 12-2 — marcas de gráficas (categorías, estadísticas y series), WCAG 1.4.11 ≥ 3:1.
// Se dibujan sobre la superficie de las tarjetas. En OSCURO además contra el fondo y la
// superficie 2 (12-2: variantes oscuras validadas). En CLARO solo la superficie: las variantes
// claras no se cambian (ámbar 600 y lima 600 dan 2.9 sobre el fondo gris, donde no se dibujan).
// No cambian con el acento (el color sigue a la entidad).
const GRAPHIC_BACKGROUNDS: Record<string, string[]> = { light: ['--surface'], dark: BACKGROUNDS };
const GRAPHIC_TOKENS = Object.keys(themes.light!).filter((k) => k.startsWith('--cat-') || k.startsWith('--stat-') || k.startsWith('--series-'));

describe.each(Object.entries(themes))('marcas de gráficas del tema "%s"', (name, theme) => {
  it('el tema define todas las categorías, estadísticas y series', () => {
    expect(Object.keys(theme).filter((k) => k.startsWith('--cat-') || k.startsWith('--stat-') || k.startsWith('--series-')).sort()).toEqual([...GRAPHIC_TOKENS].sort());
    expect(GRAPHIC_TOKENS.length).toBe(16 + 2 + 3 + 4);
  });
  for (const token of GRAPHIC_TOKENS) {
    it(`${token} ≥ 3:1 sobre ${GRAPHIC_BACKGROUNDS[name]!.join(', ')}`, () => {
      const scope = scopeFor(name, 'indigo');
      for (const bg of GRAPHIC_BACKGROUNDS[name]!) expect(ratio(token, bg, scope)).toBeGreaterThanOrEqual(3);
    });
  }
});

describe('tokens fijos', () => {
  // Componentes de la maqueta del dashboard (mismos valores en ambos temas).
  it.each([
    ['--avatar-fg', '--avatar-bg'],
    ['--badge-fg', '--badge-bg'],
  ])('%s sobre %s ≥ 4.5:1', (fg, bg) => {
    expect(ratio(fg, bg, scopeFor('light', 'indigo'))).toBeGreaterThanOrEqual(4.5);
  });

  it('banda DESARROLLO ≥ 4.5:1', () => {
    const r = contrast(resolve(components['--dev-banner-fg']!, {}), resolve(components['--dev-banner-bg']!, {}));
    expect(r).toBeGreaterThanOrEqual(4.5);
  });

  it('valores EXACTOS de la maqueta con el acento por omisión (no se cambian sin cambiar la maqueta)', () => {
    const v = (t: string, tok: string) => resolve(`var(${tok})`, scopeFor(t, 'indigo')).toUpperCase();
    expect([v('light', '--bg'), v('light', '--surface'), v('light', '--primary'), v('light', '--nav-bg')]).toEqual([
      '#F4F6F9',
      '#FFFFFF',
      '#5B5BD6',
      '#0B1B33',
    ]);
    expect([v('dark', '--bg'), v('dark', '--surface'), v('dark', '--primary'), v('dark', '--nav-bg')]).toEqual([
      '#0D1218',
      '#141B24',
      '#6E6EF0',
      '#0A0F14',
    ]);
    // Antes de la 12-2 eran valores fijos: el acento por omisión no cambia nada.
    expect([v('light', '--primary-fg'), v('light', '--link'), v('dark', '--primary-fg'), v('dark', '--link')]).toEqual(['#FFFFFF', '#4747C2', '#0D1218', '#9C9CF7']);
    expect([v('light', '--nav-item-active-bg'), v('dark', '--nav-item-active-bg'), v('dark', '--nav-item-active-fg')]).toEqual(['#5B5BD6', '#5B5BD6', '#FFFFFF']);
  });
});
