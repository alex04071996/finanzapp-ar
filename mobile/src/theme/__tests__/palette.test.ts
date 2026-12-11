import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCENT_IDS, ACCENTS, CONTROL_BORDER, CONTROL_SURFACES, STATUS, STATUS_FILL, SURFACES, themeColors, themeVars, type Scheme } from '../palette';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — la paleta del teléfono es COPIA de web/src/styles/tokens.css (capa 2b): mismos
// acentos, mismo orden y mismos valores en claro y oscuro. Además, cada acento y cada color de
// estado pasa WCAG contra los fondos del teléfono (no son los de la web: gris 900/800 en oscuro).
// ─────────────────────────────────────────────────────────────────────────

const css = readFileSync(join(__dirname, '..', '..', '..', '..', 'web', 'src', 'styles', 'tokens.css'), 'utf8');
const primitives = Object.fromEntries([...css.matchAll(/(--palette-[\w-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
const decl = (block: string) => Object.fromEntries([...block.matchAll(/(--accent-[\w-]+)\s*:\s*var\((--palette-[\w-]+)\)/g)].map((m) => [m[1]!, primitives[m[2]!]]));
const webLight = Object.fromEntries([...css.matchAll(/^\[data-accent='(\w+)'\] \{([\s\S]*?)\}/gm)].map((m) => [m[1]!, decl(m[2]!)]));
const webDark = Object.fromEntries(
  [...css.matchAll(/^\[data-scheme='dark'\]\[data-accent='(\w+)'\],\n\[data-scheme='dark'\] \[data-accent='\1'\] \{([\s\S]*?)\}/gm)].map((m) => [m[1]!, decl(m[2]!)]),
);

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('paleta del teléfono = tokens de la web', () => {
  it('mismos acentos y en el mismo orden', () => {
    expect(ACCENT_IDS).toEqual(Object.keys(webLight));
    expect(ACCENT_IDS).toEqual(Object.keys(webDark));
    expect(ACCENT_IDS[0]).toBe('indigo');
  });
  it.each(ACCENT_IDS)('%s: mismos valores en claro y oscuro', (id) => {
    const a = ACCENTS[id];
    expect(a.light).toEqual({ fill: webLight[id]!['--accent-fill'], on: webLight[id]!['--accent-on'], ink: webLight[id]!['--accent-ink'] });
    expect(a.dark).toEqual({ fill: webDark[id]!['--accent-fill'], on: webDark[id]!['--accent-on'], ink: webDark[id]!['--accent-ink'] });
  });
});

describe.each(['light', 'dark'] as Scheme[])('contraste en modo %s (fondos del teléfono)', (scheme) => {
  it.each(ACCENT_IDS)('%s: texto sobre el botón ≥ 4.5, acento como texto ≥ 4.5, relleno ≥ 3', (id) => {
    const a = ACCENTS[id][scheme];
    expect(contrast(a.on, a.fill)).toBeGreaterThanOrEqual(4.5);
    for (const bg of SURFACES[scheme]) {
      expect(contrast(a.ink, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a.fill, bg)).toBeGreaterThanOrEqual(3);
    }
  });
  it('borde de controles de formulario ≥ 3 contra sus fondos (Fase 12-3)', () => {
    for (const bg of CONTROL_SURFACES[scheme]) expect(contrast(CONTROL_BORDER[scheme], bg)).toBeGreaterThanOrEqual(3);
    expect(themeVars(scheme, 'indigo')['--c-control']).toBe(CONTROL_BORDER[scheme] === '#6b7280' ? '107 114 128' : '156 163 175');
  });
  it('éxito, peligro y aviso como texto ≥ 4.5 (antes 2.9–3.8 en oscuro)', () => {
    for (const ink of Object.values(STATUS[scheme])) for (const bg of SURFACES[scheme]) expect(contrast(ink, bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('rellenos de estado y variables', () => {
  it('texto blanco sobre éxito, peligro y aviso ≥ 4.5', () => {
    for (const fill of Object.values(STATUS_FILL)) expect(contrast('#ffffff', fill)).toBeGreaterThanOrEqual(4.5);
  });
  it('themeVars → canales RGB para `rgb(var(--c-x) / <alpha-value>)`; acento desconocido → índigo', () => {
    expect(themeVars('light', 'indigo')['--c-primary']).toBe('91 91 214');
    expect(themeVars('dark', 'teal')).toMatchObject({ '--c-primary': '45 212 191', '--c-on-primary': '13 18 24', '--c-danger': '248 113 113' });
    expect(themeColors('dark', 'nope' as never)).toEqual(themeColors('dark', 'indigo'));
  });
  it('global.css trae los mismos valores por omisión (claro + índigo)', () => {
    const g = readFileSync(join(__dirname, '..', '..', '..', 'global.css'), 'utf8');
    for (const [k, v] of Object.entries(themeVars('light', 'indigo'))) expect(g).toContain(`${k}: ${v};`);
  });
});
