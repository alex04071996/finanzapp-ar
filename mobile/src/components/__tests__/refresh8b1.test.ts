import fs from 'node:fs';
import path from 'node:path';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { QUERY_KEYS } from '@/constants/config';
import { afterOperation, invalidateDataQueries, setBundleRefresher } from '@/offline/refresh';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — refresco centralizado. Bug: con conexión, borrar un gasto que
// había cruzado el límite no actualizaba la tarjeta de presupuesto del Inicio
// (la pantalla de la cuenta invalidaba transacciones, cuenta y resumen, pero no
// el presupuesto ni el paquete). Ahora toda operación llama afterOperation().
// ─────────────────────────────────────────────────────────────────────────

function clientWithBudget() {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 120_000, retry: false } } });
  let budgetCalls = 0;
  const observer = new QueryObserver(qc, { queryKey: QUERY_KEYS.BUDGET, queryFn: async () => ({ spent: ++budgetCalls }) });
  const unsubscribe = observer.subscribe(() => {}); // la tarjeta del Inicio está en pantalla
  return { qc, calls: () => budgetCalls, unsubscribe };
}

describe('refresco tras una operación (móvil)', () => {
  it('borrar un gasto en línea vuelve a pedir el presupuesto del Inicio y renueva el paquete', async () => {
    const { qc, calls, unsubscribe } = clientWithBudget();
    await vi.waitFor(() => expect(calls()).toBe(1));
    // Antes (lo que hacía la pantalla de la cuenta al borrar): no toca el presupuesto.
    await Promise.all([['debit', 'transactions'], ['debit', 'accounts'], ['summary']].map((queryKey) => qc.invalidateQueries({ queryKey })));
    await new Promise((r) => setTimeout(r, 10));
    expect(calls()).toBe(1); // ← el bug: la tarjeta seguía con el dato viejo
    // Ahora: afterOperation() refresca todo lo de datos y el paquete.
    const refresher = vi.fn(async () => {});
    setBundleRefresher(refresher);
    await afterOperation(qc);
    await vi.waitFor(() => expect(calls()).toBe(2));
    expect(refresher).toHaveBeenCalledTimes(1);
    setBundleRefresher(null);
    unsubscribe();
  });

  it('conserva configuración y sesión', async () => {
    const qc = new QueryClient();
    for (const key of [QUERY_KEYS.INSTANCE_CONFIG, QUERY_KEYS.SECURITY_QUESTIONS, QUERY_KEYS.INVITATION_CODES, QUERY_KEYS.SUMMARY, QUERY_KEYS.BUDGET]) {
      qc.setQueryData(key, { ok: true });
    }
    await invalidateDataQueries(qc);
    const stale = (k: readonly unknown[]) => qc.getQueryState(k)!.isInvalidated;
    expect(stale(QUERY_KEYS.SUMMARY)).toBe(true);
    expect(stale(QUERY_KEYS.BUDGET)).toBe(true);
    expect(stale(QUERY_KEYS.INSTANCE_CONFIG)).toBe(false);
    expect(stale(QUERY_KEYS.SECURITY_QUESTIONS)).toBe(false);
    expect(stale(QUERY_KEYS.INVITATION_CODES)).toBe(false);
  });

  it('guarda: ninguna pantalla invalida por su cuenta (salvo configuración y sesión)', () => {
    const appDir = path.resolve(__dirname, '../../../app');
    const allowed = new Set([
      '(app)/settings/index.tsx', // configuración de la instancia
      '(auth)/change-password-required.tsx',
      '(app)/settings/invitation-codes.tsx',
      '(app)/settings/security-questions.tsx',
    ]);
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (f.endsWith('.tsx') && /\binvalidateQueries\(/.test(fs.readFileSync(p, 'utf8')) && !allowed.has(path.relative(appDir, p))) {
          offenders.push(path.relative(appDir, p));
        }
      }
    };
    walk(appDir);
    expect(offenders).toEqual([]);
  });
});
