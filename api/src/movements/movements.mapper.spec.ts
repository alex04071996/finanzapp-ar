import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dateOnly } from '../common/timezone';
import { decodeCursor, encodeCursor, signedAmountOf, toMovementDto, type MovementRow } from './movements.mapper';

const D = (s: string) => new Prisma.Decimal(s);

function row(over: Partial<MovementRow> = {}): MovementRow {
  return {
    source: 'debit',
    id: 'tx-1',
    operation_id: null,
    date: dateOnly(2026, 10, 21),
    created_at: new Date('2026-11-21T20:02:24.536Z'),
    description: 'Súper Centro',
    kind: 'expense',
    flow: 'out',
    amount: D('727.02'),
    account_id: 'acc-1',
    account_name: 'Banco Centro',
    account_archived: false,
    cp_id: null,
    cp_name: null,
    category: null,
    is_installment: null,
    total_installments: null,
    installments_remaining: null,
    installment_amount: null,
    cycle_id: null,
    legs: null,
    cashback_percentage: null,
    cashback_amount: null,
    editable: true,
    lock_reason: null,
    pay_card_id: null,
    pay_card_name: null,
    ...over,
  };
}

describe('feed de movimientos — mapeo (Fase 3b)', () => {
  it('signo desde el punto de vista del usuario; traspaso y pago de tarjeta sin signo', () => {
    expect(signedAmountOf('expense', D('10.00'))).toBe('-10.00');
    expect(signedAmountOf('income', D('10.00'))).toBe('10.00');
    expect(signedAmountOf('interest', D('0.42'))).toBe('0.42');
    expect(signedAmountOf('transfer', D('10.00'))).toBeNull();
    expect(signedAmountOf('card_payment', D('10.00'))).toBeNull();
    // Fase 3c-4: ajuste con el banco → cargo resta, abono suma.
    expect(signedAmountOf('adjustment', D('64.87'), 'out')).toBe('-64.87');
    expect(signedAmountOf('adjustment', D('28.08'), 'in')).toBe('28.08');
  });

  it('gasto de débito', () => {
    expect(toMovementDto(row())).toMatchObject({
      source: 'debit',
      kind: 'expense',
      date: '2026-11-21',
      created_at: '2026-11-21T20:02:24.536Z',
      account: { id: 'acc-1', name: 'Banco Centro', type: 'debit_account' },
      amount: '727.02',
      signed_amount: '-727.02',
      counterpart: null,
      installment: null,
    });
  });

  it('cargo de crédito a meses con categoría', () => {
    const dto = toMovementDto(
      row({
        source: 'credit',
        account_name: 'Banco Sur',
        category: 'SUPERMERCADO',
        is_installment: true,
        total_installments: 6,
        installments_remaining: 4,
        installment_amount: D('121.17'),
        cycle_id: 'cy-1',
      }),
    );
    expect(dto.account.type).toBe('credit_card');
    expect(dto.category).toBe('SUPERMERCADO');
    expect(dto.installment).toEqual({ total: 6, remaining: 4, amount: '121.17' });
    expect(dto.cycle_id).toBe('cy-1');
  });

  it('traspaso: cada lado con su cuenta contraria (null si ya no existe)', () => {
    const out = toMovementDto(row({ kind: 'transfer', flow: 'out', cp_id: 'acc-2', cp_name: 'Monedero' }));
    expect(out).toMatchObject({ kind: 'transfer', flow: 'out', signed_amount: null, counterpart: { id: 'acc-2', name: 'Monedero' } });
    const orphan = toMovementDto(row({ kind: 'transfer', flow: 'in', cp_id: 'gone', cp_name: null }));
    expect(orphan.counterpart).toEqual({ id: 'gone', name: null });
  });
});

describe('feed de movimientos — cursor keyset', () => {
  it('ida y vuelta conserva la posición (con monto en los órdenes por monto)', () => {
    const r = row();
    expect(decodeCursor('date_desc', encodeCursor('date_desc', r))).toEqual({
      date: '2026-11-21',
      createdAt: '2026-11-21T20:02:24.536Z',
      id: 'tx-1',
    });
    expect(decodeCursor('amount_asc', encodeCursor('amount_asc', r)).amount).toBe('727.02');
  });

  it('cursor de otro orden, manipulado o basura → 400', () => {
    const c = encodeCursor('date_desc', row());
    expect(() => decodeCursor('amount_desc', c)).toThrow(BadRequestException);
    expect(() => decodeCursor('date_desc', 'basura')).toThrow(BadRequestException);
    const forged = Buffer.from(JSON.stringify({ s: 'date_desc', p: { date: "x'; drop", createdAt: 'z', id: 'a' } })).toString('base64url');
    expect(() => decodeCursor('date_desc', forged)).toThrow(BadRequestException);
  });
});

describe('feed — operaciones de varias filas (Fix H1)', () => {
  it('expone operation_id, las partes (legs) y si la cuenta está archivada', () => {
    const dto = toMovementDto(
      row({
        operation_id: '0b9f2f0e-1111-4c1c-9a39-6a9f6f0a0001',
        amount: D('1000.00'),
        account_archived: true,
        legs: [
          { account_id: 'mp', account_name: 'Banco Norte', flow: 'out', amount: '543.19' },
          { account_id: 'sub', account_name: 'Banco Norte — Excedente', flow: 'out', amount: '456.81' },
        ],
      }),
    );
    expect(dto.operation_id).toBe('0b9f2f0e-1111-4c1c-9a39-6a9f6f0a0001');
    expect(dto.account.archived).toBe(true);
    expect(dto.legs).toEqual([
      { account: { id: 'mp', name: 'Banco Norte' }, flow: 'out', amount: '543.19' },
      { account: { id: 'sub', name: 'Banco Norte — Excedente' }, flow: 'out', amount: '456.81' },
    ]);
    expect(toMovementDto(row()).legs).toEqual([]);
  });
});
