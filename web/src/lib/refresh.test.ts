import fs from 'node:fs';
import path from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { afterOperation } from './queries';

// Fase 8b-1 — refresco centralizado en la web: toda operación invalida las
// consultas de datos (presupuesto, metas, resumen…) y conserva config y sesión.
describe('refresco tras una operación (web)', () => {
  it('invalida datos; conserva configuración, sesión y errores de la app', async () => {
    const qc = new QueryClient();
    const keys = [['budget', 'current'], ['plans'], ['summary'], ['debit', 'periods'], ['config'], ['auth', 'security'], ['client-errors']];
    for (const k of keys) qc.setQueryData(k, { ok: true });
    await afterOperation(qc);
    const inv = (k: string[]) => qc.getQueryState(k)!.isInvalidated;
    expect(keys.map((k) => [k[0], inv(k)])).toEqual([
      ['budget', true], ['plans', true], ['summary', true], ['debit', true], ['config', false], ['auth', false], ['client-errors', false],
    ]);
  });

  it('guarda: ninguna pantalla invalida por su cuenta (salvo sesión y el botón de refrescar alertas)', () => {
    const src = path.resolve(__dirname, '..');
    const allowed = new Set(['features/settings/SettingsPage.tsx', 'components/layout/AlertsButton.tsx', 'lib/queries.ts']);
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && !/\.test\./.test(f) && /\binvalidateQueries\(/.test(fs.readFileSync(p, 'utf8')) && !allowed.has(path.relative(src, p))) {
          offenders.push(path.relative(src, p));
        }
      }
    };
    walk(src);
    expect(offenders).toEqual([]);
  });
});
