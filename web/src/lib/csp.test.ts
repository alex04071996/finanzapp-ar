// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Fase 3d / 12-2: la CSP de producción (nginx/security-headers.conf) solo permite
// scripts propios ('self'). El tema se resuelve antes de pintar con /theme-init.js
// (archivo, no inline): index.html no puede tener scripts inline, que la CSP
// bloquearía en silencio. Nunca 'unsafe-inline' ni hashes de scripts.
describe('CSP de producción', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const headers = readFileSync(new URL('../../../nginx/security-headers.conf', import.meta.url), 'utf8');
  const csp = /Content-Security-Policy "([^"]+)"/.exec(headers)?.[1] ?? '';
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);

  it("scripts: solo 'self' (sin inline, sin hash, sin unsafe-inline)", () => {
    expect(inline).toEqual([]);
    expect(/script-src ([^;]*)/.exec(csp)?.[1]).toBe("'self'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain('sha256-');
  });

  it('el script del tema es un archivo propio, en <head>, antes del bundle', () => {
    const tag = '<script src="/theme-init.js"></script>';
    expect(html).toContain(tag);
    expect(html.indexOf(tag)).toBeLessThan(html.indexOf('</head>'));
    expect(html.indexOf(tag)).toBeLessThan(html.indexOf('/src/main.tsx'));
    expect(existsSync(new URL('../../public/theme-init.js', import.meta.url))).toBe(true);
  });

  it('estilos: nonce por petición (nginx) en la CSP y marcador en index.html; sin unsafe-inline', () => {
    expect(csp).toContain("style-src 'self' 'nonce-$request_id'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(html).toContain('<meta name="csp-nonce" content="__CSP_NONCE__" />');
  });

  it('directivas mínimas', () => {
    for (const d of ["default-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"]) {
      expect(csp).toContain(d);
    }
  });
});
