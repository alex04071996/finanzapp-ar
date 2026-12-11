import { ConflictException } from '@nestjs/common';
import { AccountType, DebitTxType, IncomeCategory, Prisma, TransactionCategory } from '@prisma/client';
import { dateOnly } from '../../common/timezone';
import type { PrismaService } from '../../prisma/prisma.service';
import type { PeriodsService } from '../periods/periods.service';
import { mergeOperations } from '../transactions/transactions.service';
import { AccountsService } from './accounts.service';

// ─────────────────────────────────────────────────────────────────────────
// Fix H1 — pruebas de comportamiento con un Prisma EN MEMORIA (cuentas y
// movimientos reales, sin BD): vaciar el sub no lo borra y genera una fila por
// cuenta con el mismo operation_id; cruzar el tope reutiliza el sub; archivar
// conserva el historial; restaurar; editar/borrar a nivel de operación.
// ─────────────────────────────────────────────────────────────────────────

const D = (s: string | number) => new Prisma.Decimal(s);
const DAY = dateOnly(2026, 10, 22);
let seq = 0;
const uid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

interface Acc {
  id: string; userId: string; name: string; type: AccountType; currentBalance: Prisma.Decimal;
  isSubAccount: boolean; parentId: string | null; createdAt: Date; updatedAt: Date; archivedAt: Date | null;
}
interface Row {
  id: string; accountId: string; userId: string; type: DebitTxType; amount: Prisma.Decimal; description: string;
  transactionDate: Date; transferCounterpartId: string | null; createdAt: Date; operationId: string | null;
  creditCardId: string | null;
  category: TransactionCategory | null; // Fase 7a-1
  incomeCategory: IncomeCategory | null;
  recurringOccurrenceId: string | null; // Fase 8a-1
  termInvestmentId: string | null; // Fase 10a-1
  propertyId: string | null; // Fase 10a-2
  rentalContractId: string | null;
  brokerId: string | null;
  jobId: string | null; // Fase 11-1
  jobPaymentId: string | null;
  reversalOf: string | null; // Fase 12-1
  jobRefundId: string | null;
}

function memoryPrisma() {
  const accounts: Acc[] = [];
  const rows: Row[] = [];
  const configs = new Map<string, { capAmount: Prisma.Decimal | null }>();
  const match = (a: Acc, w: Record<string, unknown>): boolean =>
    Object.entries(w).every(([k, v]): boolean => {
      if (k === 'OR') return (v as Record<string, unknown>[]).some((o): boolean => match(a, o));
      return (a as unknown as Record<string, unknown>)[k] === v;
    });
  const applyNum = (a: Acc, data: Record<string, unknown>) => {
    const cb = data.currentBalance as { increment?: Prisma.Decimal; decrement?: Prisma.Decimal } | undefined;
    if (cb?.increment) a.currentBalance = a.currentBalance.plus(cb.increment);
    if (cb?.decrement) a.currentBalance = a.currentBalance.minus(cb.decrement);
    if ('archivedAt' in data) a.archivedAt = data.archivedAt as Date | null;
    if (typeof data.name === 'string') a.name = data.name;
  };
  const withConfig = (a: Acc | undefined) => (a ? { ...a, investmentConfig: configs.get(a.id) ?? null } : null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {
    debitAccount: {
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        withConfig(accounts.find((a) => match(a, where)))),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => accounts.find((a) => a.id === where.id)!),
      create: jest.fn(async ({ data }: { data: Partial<Acc> }) => {
        const a: Acc = { id: uid(), createdAt: new Date(), updatedAt: new Date(), archivedAt: null, parentId: null,
          isSubAccount: false, ...data, currentBalance: D(String(data.currentBalance ?? 0)) } as Acc;
        accounts.push(a);
        return a;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const a = accounts.find((x) => x.id === where.id)!;
        applyNum(a, data);
        return a;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = accounts.filter((a) => match(a, where));
        hit.forEach((a) => applyNum(a, data));
        return { count: hit.length };
      }),
      delete: jest.fn(async () => {
        throw new Error('Fix H1: una cuenta NUNCA se borra físicamente');
      }),
    },
    debitTransaction: {
      create: jest.fn(async ({ data }: { data: Omit<Row, 'id' | 'createdAt'> }) => {
        const r = {
          ...(data as Partial<Row>),
          transferCounterpartId: (data as Partial<Row>).transferCounterpartId ?? null,
          operationId: (data as Partial<Row>).operationId ?? null,
          id: uid(),
          createdAt: new Date(Date.now() + rows.length),
        } as Row;
        rows.push(r);
        return r;
      }),
      deleteMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        for (const id of where.id.in) rows.splice(rows.findIndex((r) => r.id === id), 1);
        return { count: where.id.in.length };
      }),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(prisma)),
    // H-1 (Fase 13-2): el servicio real bloquea la cuenta con `SELECT … FOR UPDATE`
    // antes de leer su saldo. Esta simulación en memoria es de un solo hilo (sin
    // concurrencia real que proteger), así que el candado es un no-op aquí.
    $queryRaw: jest.fn(async () => []),
  };
  return { prisma, accounts, rows, configs };
}

function setup() {
  const mem = memoryPrisma();
  const svc = new AccountsService(mem.prisma as unknown as PrismaService, {} as PeriodsService);
  const principal: Acc = {
    id: 'mp', userId: 'u1', name: 'Banco Norte', type: AccountType.investment, currentBalance: D('25000.00'),
    isSubAccount: false, parentId: null, createdAt: new Date(), updatedAt: new Date(), archivedAt: null,
  };
  mem.accounts.push(principal);
  mem.configs.set('mp', { capAmount: D('25000.00') });
  return { ...mem, svc, principal };
}
const sub = (accounts: Acc[]) => accounts.find((a) => a.isSubAccount);

describe('Fix H1 — sub-apartados que no se borran', () => {
  it('depósito que cruza el tope: 2 filas con el mismo operation_id; la respuesta es la vista unida', async () => {
    const { svc, accounts, rows } = setup();
    accounts[0]!.currentBalance = D('24000.00');
    const r = await svc.applyDeposit('u1', 'mp', D('1500.00'), 'Nómina', DAY);
    expect(r.splitDeposit).toBe(true);
    expect(r.subAccountCreated).toBe(true);
    expect(rows.map((x) => [x.accountId === 'mp' ? 'principal' : 'sub', x.amount.toFixed(2)])).toEqual([
      ['principal', '1000.00'],
      ['sub', '500.00'],
    ]);
    expect(rows[0]!.operationId).toBeTruthy();
    expect(rows[1]!.operationId).toBe(rows[0]!.operationId);
    expect(r.transaction.amount.toFixed(2)).toBe('1500.00'); // vista unida para el móvil
  });

  it('retiro que vacía el sub: el sub persiste en 0 y hay UNA fila por cuenta con su monto real', async () => {
    const { svc, accounts, rows } = setup();
    await svc.applyDeposit('u1', 'mp', D('456.81'), 'Excedente', DAY); // todo al sub (principal en el tope)
    rows.length = 0;
    const r = await svc.applyExpense('u1', 'mp', D('1000.00'), 'Renta', DAY);
    expect(r.subDeleted).toBe(true); // "vaciado", ya no borrado
    expect(sub(accounts)).toBeDefined();
    expect(sub(accounts)!.currentBalance.toFixed(2)).toBe('0.00');
    expect(accounts[0]!.currentBalance.toFixed(2)).toBe('24456.81'); // 25000 − 543.19
    expect(rows.map((x) => [x.accountId === 'mp' ? 'principal' : 'sub', x.type, x.amount.toFixed(2)])).toEqual([
      ['principal', 'expense', '543.19'],
      ['sub', 'expense', '456.81'],
    ]);
    expect(new Set(rows.map((x) => x.operationId)).size).toBe(1);
    expect(rows[0]!.operationId).not.toBeNull();
    expect(r.transaction.amount.toFixed(2)).toBe('1000.00');
  });

  it('volver a cruzar el tope REUTILIZA el sub vacío (y avisa como "creado": reactivado)', async () => {
    const { svc, accounts } = setup();
    await svc.applyDeposit('u1', 'mp', D('100.00'), 'A', DAY);
    const firstSubId = sub(accounts)!.id;
    await svc.applyExpense('u1', 'mp', D('100.00'), 'B', DAY); // sub → 0
    const again = await svc.applyDeposit('u1', 'mp', D('50.00'), 'C', DAY);
    expect(accounts.filter((a) => a.isSubAccount)).toHaveLength(1);
    expect(sub(accounts)!.id).toBe(firstSubId);
    expect(sub(accounts)!.currentBalance.toFixed(2)).toBe('50.00');
    expect(again.subAccountCreated).toBe(true); // decisión 4
  });

  it('un retiro cubierto solo por el sub genera una sola fila (sin operation_id)', async () => {
    const { svc, rows } = setup();
    await svc.applyDeposit('u1', 'mp', D('300.00'), 'A', DAY);
    rows.length = 0;
    await svc.applyExpense('u1', 'mp', D('100.00'), 'B', DAY);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.operationId).toBeNull();
  });
});

describe('Fix H1 — archivar / restaurar', () => {
  it('DELETE archiva la cuenta y su sub (mismo mensaje); no hay borrado físico', async () => {
    const { svc, accounts, prisma } = setup();
    accounts[0]!.currentBalance = D('0.00');
    accounts.push({ ...accounts[0]!, id: 'sub1', isSubAccount: true, parentId: 'mp', name: 'MP — Excedente' });
    (prisma.debitAccount.findFirst as jest.Mock).mockImplementationOnce(async () => ({
      ...accounts[0], children: [accounts[1]],
    }));
    await expect(svc.remove('u1', 'mp')).resolves.toEqual({ message: 'Cuenta eliminada correctamente' });
    expect(accounts.every((a) => a.archivedAt instanceof Date)).toBe(true);
    expect(prisma.debitAccount.delete).not.toHaveBeenCalled();
  });

  it('una cuenta archivada no admite movimientos (409) hasta restaurarla', async () => {
    const { svc, accounts } = setup();
    accounts[0]!.archivedAt = new Date();
    await expect(svc.applyExpense('u1', 'mp', D('1.00'), 'x', DAY)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.applyDeposit('u1', 'mp', D('1.00'), 'x', DAY)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('Fix H1 — editar/borrar a nivel de operación', () => {
  it('revertir una operación devuelve cada parte a su cuenta y elimina sus filas', async () => {
    const { svc, accounts, rows, prisma } = setup();
    await svc.applyDeposit('u1', 'mp', D('456.81'), 'Excedente', DAY);
    rows.length = 0;
    await svc.applyExpense('u1', 'mp', D('1000.00'), 'Renta', DAY);
    await svc.revertOperationRows(prisma as never, [...rows]);
    expect(rows).toHaveLength(0);
    expect(accounts[0]!.currentBalance.toFixed(2)).toBe('25000.00');
    expect(sub(accounts)!.currentBalance.toFixed(2)).toBe('456.81');
  });

  it('409 si revertir dejaría una cuenta en negativo (el dinero ya se movió)', async () => {
    const { svc, accounts, rows, prisma } = setup();
    accounts[0]!.currentBalance = D('24000.00');
    await svc.applyDeposit('u1', 'mp', D('1500.00'), 'Nómina', DAY); // 1000 principal + 500 sub
    const depositRows = [...rows];
    await svc.applyExpense('u1', 'mp', D('500.00'), 'Gasto', DAY); // vacía el sub
    await expect(svc.revertOperationRows(prisma as never, depositRows)).rejects.toBeInstanceOf(ConflictException);
  });

  it('la lista del móvil une las filas de una operación (monto total, id del principal)', () => {
    const base = { userId: 'u1', type: DebitTxType.expense, description: 'Renta', transactionDate: DAY,
      transferCounterpartId: null, createdAt: new Date(), creditCardId: null, category: null, incomeCategory: null, recurringOccurrenceId: null, termInvestmentId: null, propertyId: null, rentalContractId: null, brokerId: null, jobId: null, jobPaymentId: null, reversalOf: null, jobRefundId: null };
    const merged = mergeOperations(
      [
        { ...base, id: 's', accountId: 'sub', amount: D('456.81'), operationId: 'op' },
        { ...base, id: 'p', accountId: 'mp', amount: D('543.19'), operationId: 'op' },
        { ...base, id: 'x', accountId: 'mp', amount: D('20.00'), operationId: null },
      ],
      'mp',
    );
    expect(merged.map((m) => [m.id, m.accountId, m.amount.toFixed(2)])).toEqual([
      ['p', 'mp', '1000.00'],
      ['x', 'mp', '20.00'],
    ]);
  });
});

import { reconstructDailyCloses } from '../../snapshots/daily-reconstruct';
describe('Fix H1 — la reconstrucción diaria vuelve a cuadrar al centavo', () => {
  it('tras depósito dividido, vaciado del sub y nuevo depósito, el cierre de AYER = saldos de partida', async () => {
    const { svc, accounts, rows } = setup();
    accounts[0]!.currentBalance = D('24000.00');
    // Hoy: depósito que cruza el tope, gasto que vacía el sub, depósito que lo reutiliza.
    await svc.applyDeposit('u1', 'mp', D('1500.00'), 'Nómina', DAY);
    await svc.applyExpense('u1', 'mp', D('800.00'), 'Renta', DAY);
    await svc.applyDeposit('u1', 'mp', D('300.00'), 'Bono', DAY);
    const yesterday = dateOnly(2026, 10, 21);
    const [close] = reconstructDailyCloses(
      accounts.map((a) => ({ id: a.id, name: a.name, parentId: a.parentId, currentBalance: a.currentBalance,
        createdDay: dateOnly(2026, 0, 1) })),
      rows.map((r) => ({ accountId: r.accountId, date: r.transactionDate, type: r.type, amount: r.amount })),
      [],
      [yesterday],
    );
    // Antes de hoy: principal 24000 y sub en 0 → cada cuenta y el total cuadran.
    expect(close!.total.toFixed(2)).toBe('24000.00');
    const byId = new Map(close!.accounts.map((a) => [a.accountId, a.balance.toFixed(2)]));
    expect(byId.get('mp')).toBe('24000.00');
    expect(byId.get(sub(accounts)!.id)).toBe('0.00');
  });
});
