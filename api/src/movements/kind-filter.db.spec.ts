import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType } from '@prisma/client';
import type { MovementKind } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { PropertiesService } from '../properties/properties.service';
import { BrokersService } from '../brokers/brokers.service';
import { PriceProviderRegistry } from '../brokers/prices/price-provider';
import { MovementsService } from './movements.service';
import { MOVEMENT_KINDS, MovementsExportQueryDto, MovementsQueryDto } from './dto/movements-query.dto';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — filtro «Tipo» de Movimientos. Antes la lista del API se escribía a mano y le
// faltaban `property` y `broker` (400 al elegir Inmueble o Bolsa). Ahora sale del tipo de
// contracts (`valuesOf<MovementKind>`), el mismo que exige el `Record<MovementKind, …>` de las
// opciones de la web. La prueba recorre TODOS los tipos: el DTO del feed y el de la exportación
// los aceptan, y el feed devuelve solo movimientos de ese tipo (Inmueble y Bolsa, exactos).
// Usuario desechable `zz_kindfilter_*` en la BD de DESARROLLO.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_kindfilter_';

// Las 11 opciones que ofrece la web (KIND_LABELS es Record<MovementKind, string>: mismas claves).
const ALL_KINDS: Record<MovementKind, true> = {
  expense: true, income: true, interest: true, transfer: true, card_payment: true, adjustment: true,
  loan: true, investment: true, property: true, broker: true, refund: true,
};

describe('Fase 12-2 — validación del filtro kind', () => {
  it('la lista del API es exactamente la del contrato', () => {
    expect([...MOVEMENT_KINDS].sort()).toEqual(Object.keys(ALL_KINDS).sort());
  });

  it.each(Object.keys(ALL_KINDS))('kind=%s se acepta en el feed y en la exportación', async (kind) => {
    for (const Dto of [MovementsQueryDto, MovementsExportQueryDto]) {
      const dto = plainToInstance(Dto, { kind });
      expect(await validate(dto)).toEqual([]);
      expect(dto.kind).toEqual([kind]);
    }
  });

  it('varios a la vez (repetible o con coma) y un valor desconocido → error', async () => {
    expect(await validate(plainToInstance(MovementsQueryDto, { kind: 'property,broker' }))).toEqual([]);
    expect(await validate(plainToInstance(MovementsQueryDto, { kind: ['property', 'broker'] }))).toEqual([]);
    expect((await validate(plainToInstance(MovementsQueryDto, { kind: 'stocks' }))).length).toBe(1);
  });
});

(RUN ? describe : describe.skip)('Fase 12-2 — filtro kind contra la BD de dev', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const accounts = new AccountsService(prisma, new PeriodsService(prisma), events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const occ = new RecurringOccurrencesService(prisma, new NotificationsService(prisma), debitTx, creditTx, accounts);
  const props = new PropertiesService(prisma, accounts, occ);
  const brokers = new BrokersService(prisma, accounts, new PriceProviderRegistry(prisma));
  const movements = new MovementsService(prisma);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await prisma.user.delete({ where: { id: u.id } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    const cash = (await accounts.create(userId, { name: 'Nómina kf', type: AccountType.cash, initial_balance: 50000 })).id;
    const other = (await accounts.create(userId, { name: 'Ahorro kf', type: AccountType.cash, initial_balance: 0 })).id;
    await debitTx.create(userId, { account_id: cash, type: 'expense', amount: 120, description: 'súper', transaction_date: '2026-11-10', category: 'SUPERMERCADO' } as CreateDebitTransactionDto);
    await debitTx.create(userId, { account_id: cash, type: 'deposit', amount: 900, description: 'nómina', transaction_date: '2026-11-15', category: 'NOMINA' } as CreateDebitTransactionDto);
    await accounts.transfer(userId, { from_account_id: cash, to_account_id: other, amount: 300, transaction_date: '2026-11-16' } as never);
    await props.create(userId, {
      name: 'Depa kf', type: 'departamento', purchase_date: '2026-11-17', purchase_price: 800000,
      initial_valuation: { value: 800000 }, outflow: { account_id: cash, amount: 10000 },
    });
    const broker = (await brokers.create(userId, { name: 'Casa kf', date: '2026-11-18' } as never)).broker.id;
    await brokers.deposit(userId, broker, { account_id: cash, amount: 5000, date: '2026-11-18' });
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const feed = (kind: MovementKind[]) =>
    movements.list(userId, plainToInstance(MovementsQueryDto, { kind, limit: 200 }));

  it.each(Object.keys(ALL_KINDS) as MovementKind[])('kind=%s devuelve solo movimientos de ese tipo', async (kind) => {
    const r = await feed([kind]);
    expect(r.items.every((m) => m.kind === kind)).toBe(true);
  });

  it('Inmueble y Bolsa devuelven exactamente sus movimientos', async () => {
    const property = (await feed(['property'])).items;
    expect(property.map((m) => [m.kind, m.amount])).toEqual([['property', '10000.00']]);
    const broker = (await feed(['broker'])).items;
    expect(broker.map((m) => [m.kind, m.amount])).toEqual([['broker', '5000.00']]);
    const both = (await feed(['property', 'broker'])).items.map((m) => m.kind).sort();
    expect(both).toEqual(['broker', 'property']);
    // Sin filtro aparecen junto con los demás (gasto, depósito, traspaso).
    const all = (await feed([])).items.map((m) => m.kind);
    expect(new Set(all)).toEqual(new Set(['expense', 'income', 'transfer', 'property', 'broker']));
  });
});
