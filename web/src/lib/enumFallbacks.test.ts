import { createRequire } from 'node:module';
import path from 'node:path';
import { Info } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import type { MovementDto } from '@finanzapp/contracts';
// Módulo .mjs compartido con mobile/.
import { listSources, scanHookOrder } from '../../../scripts/lib/hook-order-scan.mjs';
import { labelOf, metaOf, movementChip } from './labels';
import { notificationIcon, notificationTarget } from './notifications';
import { ruleText } from '@/features/recurring/labels';

// Fix C1 — convención: un valor de enum nuevo degrada a un neutro (nunca truena
// ni deja "undefined"), y ningún componente llama hooks tras un return temprano.

describe('valores de enum desconocidos', () => {
  it('labelOf / metaOf', () => {
    expect(labelOf({ a: 'Alfa' }, 'a')).toBe('Alfa');
    expect(labelOf({ a: 'Alfa' }, 'zeta')).toBe('zeta');
    expect(labelOf({ a: 'Alfa' }, 'zeta', 'Otro')).toBe('Otro');
    expect(labelOf({ a: 'Alfa' }, undefined)).toBe('—');
    expect(labelOf({ a: 'Alfa' }, 'constructor')).toBe('constructor');
    expect(metaOf({ a: 1 }, 'b', 0)).toBe(0);
  });

  it('alerta de un tipo nuevo: ícono neutro y destino el Resumen', () => {
    expect(notificationIcon('tipo_del_futuro').icon).toBe(Info);
    expect(notificationTarget({ type: 'tipo_del_futuro' as never, reference_id: null, reference_type: null })).toEqual({ to: '/' });
    expect(notificationTarget({ type: 'recurring_paused', reference_id: null, reference_type: null })).toEqual({ to: '/recurring' });
  });

  it('movimiento de un tipo nuevo y frecuencia nueva: texto neutro', () => {
    expect(movementChip({ kind: 'tipo_nuevo', category: null, categorizable: false } as unknown as MovementDto)).toBe('Movimiento');
    expect(
      ruleText({ frequency: 'cada_luna' as never, interval_months: null, start_date: '2026-01-31', end_type: 'none', end_date: null, max_occurrences: null }),
    ).toBe('cada_luna');
  });
});

describe('regla de hooks (web)', () => {
  it('ningún hook después de un return temprano en src/', () => {
    const root = path.resolve(__dirname, '../..');
    const ts = createRequire(path.join(root, 'package.json'))('typescript');
    const files = listSources(path.join(root, 'src'));
    expect(files.length).toBeGreaterThan(50);
    expect(scanHookOrder(ts, files, root)).toEqual([]);
  });
});
