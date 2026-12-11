import { describe, expect, it } from 'vitest';
import { formatAgo } from '../ago';
import { subFromJwt } from '../jwt';

const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('utilidades offline', () => {
  it('sub de un JWT (base64url, sin padding, con acentos) o null si no es válido', () => {
    expect(subFromJwt(`x.${b64url({ sub: '3f2a-uuid', name: 'José' })}.sig`)).toBe('3f2a-uuid');
    expect(subFromJwt(`x.${b64url({ sid: 'no-sub' })}.sig`)).toBeNull();
    expect(subFromJwt('basura')).toBeNull();
    expect(subFromJwt(null)).toBeNull();
  });

  it('"hace X" del aviso sin conexión', () => {
    const now = Date.parse('2026-11-24T18:00:00Z');
    expect(formatAgo(now - 20_000, now)).toBe('hace un momento');
    expect(formatAgo(now - 5 * 60_000, now)).toBe('hace 5 min');
    expect(formatAgo(now - 3 * 3_600_000, now)).toBe('hace 3 h');
    expect(formatAgo(now - 26 * 3_600_000, now)).toBe('hace 1 día');
    expect(formatAgo(now - 4 * 86_400_000, now)).toBe('hace 4 días');
  });
});
