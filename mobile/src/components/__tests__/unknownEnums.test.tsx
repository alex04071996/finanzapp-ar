// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { DebitAccount, DebitTransaction, MovementDto } from '@finanzapp/contracts';
import { labelOf, metaOf } from '@/lib/labelOf';
import { categoryLabel } from '@/constants/categories';
import { MovementRow } from '@/components/offline/MovementRow';
import { DebitTransactionItem } from '@/components/debit/DebitTransactionItem';
import { AccountItem } from '@/components/debit/AccountItem';
import { render } from '@/test/render';

// Fix C1 — convención: un valor de enum que el APK no conoce (servidor más nuevo,
// caché vieja) degrada a un neutro; nunca truena ni deja el texto vacío.

describe('labelOf / metaOf', () => {
  const MAP = { a: 'Alfa', b: 'Beta' };
  it('conocido → su etiqueta; desconocido → fallback o el valor crudo; vacío → "—"', () => {
    expect(labelOf(MAP, 'a')).toBe('Alfa');
    expect(labelOf(MAP, 'zeta')).toBe('zeta');
    expect(labelOf(MAP, 'zeta', 'Otro')).toBe('Otro');
    expect(labelOf(MAP, null)).toBe('—');
    expect(labelOf(MAP, 'toString')).toBe('toString'); // nada heredado de Object
    expect(metaOf({ x: { c: 1 } }, 'y', { c: 0 })).toEqual({ c: 0 });
    expect(categoryLabel('CATEGORIA_DEL_FUTURO')).toBe('CATEGORIA_DEL_FUTURO');
    expect(categoryLabel('COMISIONES_INTERESES')).toBe('Comisiones e intereses');
  });
});

describe('renglones con valores nuevos', () => {
  it('movimiento de un tipo desconocido, gasto de débito de un tipo desconocido y frecuencia desconocida', async () => {
    const m = {
      id: 'm1', kind: 'tipo_nuevo', description: 'Algo', amount: '10.00', signed_amount: '-10.00', date: '2026-11-26',
      category: 'CATEGORIA_DEL_FUTURO', account: { id: 'a', name: 'Banco Centro' }, counterpart: null, paid_card: null,
    } as unknown as MovementDto;
    const t = {
      id: 't', type: 'tipo_nuevo', amount: '5.00', description: 'Otro', transaction_date: '2026-11-26', category: null,
    } as unknown as DebitTransaction;
    const a = {
      id: 'a', name: 'Inversión', type: 'investment', current_balance: '100.00', total_balance: '100.00', sub_account: null,
      investment_config: { annual_rate: '10', payment_frequency: 'cada_luna' },
    } as unknown as DebitAccount;
    const r = await render(
      createElement('div', null,
        createElement(MovementRow, { m }),
        createElement(DebitTransactionItem, { transaction: t }),
        createElement(AccountItem, { account: a, onPress: () => {} }),
      ),
    );
    expect(r.errors).toEqual([]);
    const text = r.text();
    expect(text).toContain('Movimiento · CATEGORIA_DEL_FUTURO');
    expect(text).toContain('tipo_nuevo');
    expect(text).toContain('cada_luna');
    await r.unmount();
  });
});
