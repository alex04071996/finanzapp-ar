import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, type Broker, type Instrument, type InstrumentPrice, type Trade } from '@prisma/client';
import type {
  BrokerCashMovementDto,
  BrokerDetailResponse,
  BrokerMutationResponse,
  BrokersResponse,
  BrokerSummary,
  DividendDto,
  InstrumentDto,
  InstrumentPriceDto,
  InstrumentRef,
  PositionDto,
  TradeDto,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { accountArchived, insufficientFunds, notFound, validationError } from '../common/rejection';
import { dateStr, isoStr, money } from '../common/serialize';
import { civilToday, dateOnly, parseCivilDateOnly, utcParts } from '../common/timezone';
import { avgCost, dividendsPending, marketValue, OversellError, replayTrades, splitWithdrawal, tradeCashEffect, tradeTotal, ZERO } from './broker-calc';
import { brokerPositionOf, loadPortfolio, type BrokerBook, type Portfolio } from './broker-ledger';
import { PriceProviderRegistry } from './prices/price-provider';
import { expectedResponse, loadExpected } from './expected-dividends-ledger';
import type {
  BrokerDepositDto,
  BrokerWithdrawalDto,
  CreateBrokerDto,
  CreateDividendDto,
  CreateInstrumentDto,
  CreateTradeDto,
  SetInstrumentPriceDto,
  UpdateBrokerDto,
  UpdateInstrumentDto,
} from './dto/brokers.dto';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — casas de bolsa, instrumentos, operaciones, dividendos y precios.
//  - Depósito banco → casa de bolsa: `broker_deposit` (PF1; traspaso, no es gasto).
//  - Retiro: parte "rendimiento" (≤ dividendos pendientes) = `interest`
//    ("Rendimientos") + resto `broker_withdrawal` (capital), con operation_id común.
//  - Comprar, vender y los dividendos solo mueven el efectivo de la casa de bolsa:
//    no tocan el débito, la liquidez neta ni Estadísticas.
//  - Costo promedio y ganancia realizada: recorrido de las operaciones
//    (broker-calc.ts), sin redondear; nunca menos de 0 títulos.
//  - Todo mutador bloquea la fila de la casa de bolsa (FOR UPDATE).
// ─────────────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const qty = (d: Prisma.Decimal): string => d.toDecimalPlaces(6).toFixed();
const fee = (d: Prisma.Decimal): string => d.toDecimalPlaces(4).toFixed();

const instrumentRef = (i: Instrument): InstrumentRef => ({ id: i.id, ticker: i.ticker, name: i.name, type: i.type, market: i.market });
// Fase 10b-1: configuración de dividendos esperados de la emisora.
const dividendConfig = (i: Instrument) => ({
  pays_dividends: i.paysDividends,
  dividend_months: [...i.dividendMonths].sort((a, b) => a - b),
  dividend_day: i.dividendDay,
  dividend_per_share: i.dividendPerShare ? qty(i.dividendPerShare) : null,
});
const instrumentDto = (i: Instrument, lp: InstrumentPrice | null | undefined, hasHistory: boolean): InstrumentDto => ({
  ...instrumentRef(i),
  ...dividendConfig(i),
  last_price: lp ? priceDto(lp) : null,
  has_history: hasHistory,
});

type DividendFields = Pick<CreateInstrumentDto, 'pays_dividends' | 'dividend_months' | 'dividend_day' | 'dividend_per_share'>;
/**
 * Datos de dividendos a guardar (alta o edición). Activar fija `dividends_from` = día 1
 * del mes en curso (el mes de activación cuenta aunque el día ya pasó); apagar limpia
 * meses y monto; seguir activo conserva el inicio. Sin campos de dividendos: nada.
 */
function dividendData(dto: DividendFields, current: Instrument | null, today: Date): Prisma.InstrumentUncheckedUpdateInput {
  const touched = dto.pays_dividends !== undefined || dto.dividend_months !== undefined || dto.dividend_day !== undefined || dto.dividend_per_share !== undefined;
  if (!touched) return {};
  const pays = dto.pays_dividends ?? current?.paysDividends ?? false;
  const day = dto.dividend_day ?? current?.dividendDay ?? 15;
  if (!pays) return { paysDividends: false, dividendMonths: [], dividendDay: day, dividendPerShare: null, dividendsFrom: null };
  const months = [...new Set(dto.dividend_months ?? current?.dividendMonths ?? [])].sort((a, b) => a - b);
  const perShare = dto.dividend_per_share !== undefined ? dto.dividend_per_share : current?.dividendPerShare ?? null;
  if (!months.length) throw validationError('Elige al menos un mes de pago de dividendos');
  if (perShare === null || perShare === undefined || !D(perShare).gt(0)) throw validationError('Indica el monto estimado por título (mayor a 0)');
  const t = utcParts(today);
  return {
    paysDividends: true,
    dividendMonths: months,
    dividendDay: day,
    dividendPerShare: D(perShare).toDecimalPlaces(6),
    dividendsFrom: current?.paysDividends && current.dividendsFrom ? current.dividendsFrom : dateOnly(t.year, t.month, 1),
  };
}
const priceDto = (p: InstrumentPrice): InstrumentPriceDto => ({ id: p.id, instrument_id: p.instrumentId, date: dateStr(p.date), price: qty(p.price), source: p.source });

@Injectable()
export class BrokersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly providers: PriceProviderRegistry,
  ) {}

  // ════════════════ Lecturas ════════════════

  async list(userId: string, now: Date = new Date()): Promise<BrokersResponse> {
    const pf = await loadPortfolio(this.prisma, userId);
    const positions = pf.books.flatMap((b) => this.positions(pf, b));
    const items = pf.books.map((b) => this.summary(pf, b));
    const used = new Set(pf.trades.map((t) => t.instrumentId));
    const [divInstr, priceInstr] = await Promise.all([
      this.prisma.dividend.findMany({ where: { userId, instrumentId: { not: null } }, select: { instrumentId: true }, distinct: ['instrumentId'] }),
      this.prisma.instrumentPrice.findMany({ where: { userId }, select: { instrumentId: true }, distinct: ['instrumentId'] }),
    ]);
    divInstr.forEach((d) => d.instrumentId && used.add(d.instrumentId));
    priceInstr.forEach((p) => used.add(p.instrumentId));
    const instruments: InstrumentDto[] = [...pf.instruments.values()].map((i) => instrumentDto(i, pf.lastPrice.get(i.id), used.has(i.id)));
    const pos = brokerPositionOf(pf);
    const sum = (f: (s: BrokerSummary) => string) => money(items.reduce((a, s) => a.plus(f(s)), ZERO));
    return {
      items,
      positions,
      instruments,
      totals: {
        cash: sum((s) => s.cash),
        positions_value: sum((s) => s.positions_value),
        total: sum((s) => s.total),
        dividends_pending: sum((s) => s.dividends_pending),
        realized_gain: sum((s) => s.realized_gain),
        unrealized_gain: sum((s) => s.unrealized_gain),
        oldest_price_date: dateStr(pos.oldestPriceDate),
        unpriced_count: pos.unpriced,
      },
      provider: await this.providers.status(),
      expected_dividends: expectedResponse(await loadExpected(this.prisma, userId, civilToday(now))),
    };
  }

  async detail(userId: string, id: string): Promise<BrokerDetailResponse> {
    await this.owned(userId, id);
    const pf = await loadPortfolio(this.prisma, userId);
    const book = pf.books.find((b) => b.broker.id === id)!;
    const [trades, dividends, cash] = await Promise.all([
      this.prisma.trade.findMany({ where: { brokerId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
      this.prisma.dividend.findMany({ where: { brokerId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
      this.prisma.brokerCashMovement.findMany({ where: { brokerId: id }, include: { account: true }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    ]);
    const instrIds = [...new Set([...trades.map((t) => t.instrumentId), ...dividends.flatMap((d) => (d.instrumentId ? [d.instrumentId] : []))])];
    const prices = instrIds.length
      ? await this.prisma.instrumentPrice.findMany({ where: { instrumentId: { in: instrIds } }, orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }], take: 200 })
      : [];
    return {
      broker: this.summary(pf, book),
      positions: this.positions(pf, book),
      trades: trades.map((t) => this.tradeDto(pf, book, t)),
      dividends: dividends.map(
        (d): DividendDto => ({
          id: d.id,
          broker_id: d.brokerId,
          instrument: d.instrumentId ? instrumentRef(pf.instruments.get(d.instrumentId)!) : null,
          date: dateStr(d.date),
          gross: d.gross ? money(d.gross) : null,
          withheld: money(d.withheld),
          net: money(d.net),
          note: d.note,
          created_at: isoStr(d.createdAt),
        }),
      ),
      cash_movements: cash.map(
        (m): BrokerCashMovementDto => ({
          id: m.id,
          broker_id: m.brokerId,
          kind: m.kind,
          date: dateStr(m.date),
          amount: money(m.amount),
          yield_part: money(m.yieldPart),
          capital_part: money(m.amount.minus(m.yieldPart)),
          account: m.account ? { id: m.account.id, name: m.account.name, archived: m.account.archivedAt !== null } : null,
          operation_id: m.operationId,
          note: m.note,
          created_at: isoStr(m.createdAt),
        }),
      ),
      prices: prices.map(priceDto),
    };
  }

  // ════════════════ Casas de bolsa ════════════════

  async create(userId: string, dto: CreateBrokerDto, now: Date = new Date()): Promise<BrokerDetailResponse> {
    const today = civilToday(now);
    const date = dto.date ? this.past(dto.date, 'date', 'La fecha del efectivo inicial', today) : today;
    const opening = D(dto.opening_cash ?? 0);
    const broker = await this.prisma.$transaction(async (tx) => {
      const b = await tx.broker.create({ data: { userId, name: dto.name.trim(), note: dto.note ?? null, cashBalance: opening } });
      if (opening.gt(0)) await tx.brokerCashMovement.create({ data: { userId, brokerId: b.id, kind: 'opening', date, amount: opening } });
      return b;
    });
    return this.detail(userId, broker.id);
  }

  async update(userId: string, id: string, dto: UpdateBrokerDto): Promise<BrokerDetailResponse> {
    await this.owned(userId, id);
    await this.prisma.broker.update({
      where: { id },
      data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.note !== undefined ? { note: dto.note } : {}) },
    });
    return this.detail(userId, id);
  }

  /** Sin historia: se borra. Con historia: se archiva solo sin efectivo ni posiciones abiertas. */
  async remove(userId: string, id: string, now: Date = new Date()): Promise<{ archived: boolean }> {
    await this.owned(userId, id);
    return this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, id);
      const book = (await loadPortfolio(tx, userId)).books.find((x) => x.broker.id === id)!;
      if (book.historyCount === 0) {
        await tx.broker.delete({ where: { id } });
        return { archived: false };
      }
      if (b.cashBalance.gt(0)) throw new ConflictException('La casa de bolsa tiene efectivo: retíralo antes de archivarla');
      if ([...book.positions.values()].some((p) => p.titles.gt(0))) throw new ConflictException('La casa de bolsa tiene posiciones abiertas: véndelas antes de archivarla');
      await tx.broker.update({ where: { id }, data: { archivedAt: now } });
      return { archived: true };
    });
  }

  // ════════════════ Efectivo: depósito y retiro ════════════════

  async deposit(userId: string, id: string, dto: BrokerDepositDto, now: Date = new Date()): Promise<BrokerMutationResponse> {
    const date = dto.date ? this.past(dto.date, 'date', 'El depósito', civilToday(now)) : civilToday(now);
    await this.prisma.$transaction(async (tx) => {
      const b = await this.lockActive(tx, userId, id);
      await this.activeAccount(tx, userId, dto.account_id);
      const amount = D(dto.amount);
      const operationId = randomUUID();
      await this.accounts.applyBrokerMovementInTx(tx, userId, dto.account_id, amount, `Depósito a ${b.name}`.slice(0, 255), date, 'broker_deposit', { brokerId: id, operationId });
      await tx.brokerCashMovement.create({ data: { userId, brokerId: id, kind: 'deposit', date, amount, accountId: dto.account_id, operationId, note: dto.note ?? null } });
      await tx.broker.update({ where: { id }, data: { cashBalance: { increment: amount } } });
    });
    return this.mutation(userId, id, 'Depósito registrado');
  }

  /**
   * Retiro al banco: la parte "rendimiento" (por omisión mín(retiro, dividendos
   * pendientes); solo se puede bajar) entra como `interest` "Rendimientos"; el resto,
   * `broker_withdrawal` (capital). Una sola operación.
   */
  async withdraw(userId: string, id: string, dto: BrokerWithdrawalDto, now: Date = new Date()): Promise<BrokerMutationResponse> {
    const date = dto.date ? this.past(dto.date, 'date', 'El retiro', civilToday(now)) : civilToday(now);
    let message = '';
    await this.prisma.$transaction(async (tx) => {
      const b = await this.lockActive(tx, userId, id);
      await this.activeAccount(tx, userId, dto.account_id);
      const amount = D(dto.amount);
      if (amount.gt(b.cashBalance)) throw insufficientFunds(`Efectivo insuficiente en ${b.name} (${money(b.cashBalance)})`);
      const pending = await this.pendingOf(tx, id);
      let split: { yieldPart: Prisma.Decimal; capital: Prisma.Decimal };
      try {
        split = splitWithdrawal(amount, pending, dto.yield_part === undefined ? null : D(dto.yield_part));
      } catch (e) {
        throw validationError(e instanceof RangeError ? e.message : 'Parte de rendimiento inválida');
      }
      const operationId = randomUUID();
      const link = { brokerId: id, operationId };
      if (split.yieldPart.gt(0)) await this.accounts.applyBrokerMovementInTx(tx, userId, dto.account_id, split.yieldPart, `Rendimientos de ${b.name}`.slice(0, 255), date, 'interest', link);
      if (split.capital.gt(0)) await this.accounts.applyBrokerMovementInTx(tx, userId, dto.account_id, split.capital, `Retiro de ${b.name}`.slice(0, 255), date, 'broker_withdrawal', link);
      await tx.brokerCashMovement.create({
        data: { userId, brokerId: id, kind: 'withdrawal', date, amount, yieldPart: split.yieldPart, accountId: dto.account_id, operationId, note: dto.note ?? null },
      });
      await tx.broker.update({ where: { id }, data: { cashBalance: { decrement: amount } } });
      message = split.yieldPart.gt(0) ? `Retiro registrado: ${money(split.yieldPart)} de rendimientos y ${money(split.capital)} de capital` : 'Retiro registrado (capital)';
    });
    return this.mutation(userId, id, message);
  }

  /** Deshace un efectivo inicial, depósito o retiro (con sus movimientos del banco). */
  async removeCashMovement(userId: string, movementId: string): Promise<BrokerMutationResponse> {
    const m = await this.prisma.brokerCashMovement.findFirst({ where: { id: movementId, userId } });
    if (!m) throw notFound('Movimiento no encontrado');
    await this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, m.brokerId);
      if (m.operationId) {
        const rows = await tx.debitTransaction.findMany({ where: { userId, operationId: m.operationId } });
        const closed = await tx.monthlyPeriod.count({ where: { userId, status: 'closed', startDate: { lte: m.date }, endDate: { gte: m.date } } });
        if (closed > 0) throw new ConflictException('No se puede deshacer: el movimiento está en un periodo cerrado del corte mensual');
        await this.accounts.revertOperationRows(tx, rows);
      }
      const delta = m.kind === 'withdrawal' ? m.amount : m.amount.negated();
      if (b.cashBalance.plus(delta).lt(0)) throw new ConflictException('No se puede deshacer: el efectivo de la casa de bolsa quedaría en negativo');
      await tx.brokerCashMovement.delete({ where: { id: m.id } });
      await tx.broker.update({ where: { id: b.id }, data: { cashBalance: { increment: delta } } });
    });
    return this.mutation(userId, m.brokerId, 'Movimiento eliminado');
  }

  // ════════════════ Instrumentos ════════════════

  async createInstrument(userId: string, dto: CreateInstrumentDto, now: Date = new Date()): Promise<InstrumentDto> {
    const i = await this.prisma.$transaction((tx) => this.findOrCreateInstrument(tx, userId, dto, civilToday(now)));
    return instrumentDto(i, null, false);
  }

  async updateInstrument(userId: string, id: string, dto: UpdateInstrumentDto, now: Date = new Date()): Promise<InstrumentDto> {
    const current = await this.ownedInstrument(userId, id);
    try {
      const i = await this.prisma.instrument.update({
        where: { id },
        data: {
          ...(dto.ticker !== undefined ? { ticker: normTicker(dto.ticker) } : {}),
          ...(dto.name !== undefined ? { name: dto.name?.trim() || null } : {}),
          ...(dto.type !== undefined ? { type: dto.type } : {}),
          ...(dto.market !== undefined ? { market: dto.market } : {}),
          ...dividendData(dto, current, civilToday(now)),
        },
      });
      return instrumentDto(i, null, true);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Ya tienes esa clave en ese mercado');
      throw e;
    }
  }

  async removeInstrument(userId: string, id: string): Promise<void> {
    await this.ownedInstrument(userId, id);
    const [t, d, p] = await Promise.all([
      this.prisma.trade.count({ where: { instrumentId: id } }),
      this.prisma.dividend.count({ where: { instrumentId: id } }),
      this.prisma.instrumentPrice.count({ where: { instrumentId: id } }),
    ]);
    if (t + d + p > 0) throw new ConflictException('El instrumento tiene operaciones, dividendos o precios: no se borra');
    await this.prisma.instrument.delete({ where: { id } });
  }

  // ════════════════ Operaciones ════════════════

  async createTrade(userId: string, brokerId: string, dto: CreateTradeDto, now: Date = new Date()): Promise<BrokerMutationResponse> {
    const date = dto.date ? this.past(dto.date, 'date', 'La operación', civilToday(now)) : civilToday(now);
    if (!dto.instrument_id && !dto.instrument) throw validationError('Indica el instrumento (instrument_id o instrument)');
    if (dto.opening && dto.side !== 'buy') throw validationError('"Ya la tenía" solo aplica a compras');
    let message = '';
    await this.prisma.$transaction(async (tx) => {
      const b = await this.lockActive(tx, userId, brokerId);
      const instrument = dto.instrument_id ? await this.ownedInstrument(userId, dto.instrument_id, tx) : await this.findOrCreateInstrument(tx, userId, dto.instrument!, civilToday(now));
      const draft = {
        id: '__new__',
        instrumentId: instrument.id,
        side: dto.side,
        date,
        createdAt: now,
        titles: D(dto.titles),
        price: D(dto.price),
        commission: D(dto.commission ?? 0),
        vat: D(dto.vat ?? 0),
        opening: dto.opening ?? false,
      };
      if (draft.side === 'sell' && draft.commission.plus(draft.vat).gte(draft.titles.times(draft.price))) throw validationError('La comisión y su IVA no pueden igualar o superar el importe de la venta');
      const others = await tx.trade.findMany({ where: { brokerId, instrumentId: instrument.id } });
      this.replayOrReject([...others, draft], instrument);
      const effect = tradeCashEffect(draft);
      if (b.cashBalance.plus(effect).lt(0)) {
        throw insufficientFunds(`Efectivo insuficiente en ${b.name}: la compra cuesta ${money(effect.negated())} y hay ${money(b.cashBalance)}. Deposita antes o marca "Ya la tenía".`);
      }
      await tx.trade.create({
        data: {
          userId,
          brokerId,
          instrumentId: instrument.id,
          side: draft.side,
          date,
          titles: draft.titles,
          price: draft.price,
          commission: draft.commission,
          vat: draft.vat,
          opening: draft.opening,
          note: dto.note ?? null,
          createdAt: now,
        },
      });
      if (!effect.isZero()) await tx.broker.update({ where: { id: brokerId }, data: { cashBalance: { increment: effect } } });
      message = `${draft.side === 'buy' ? 'Compra' : 'Venta'} de ${qty(draft.titles)} ${instrument.ticker} registrada (${money(tradeTotal(draft))})`;
    });
    return this.mutation(userId, brokerId, message);
  }

  async removeTrade(userId: string, tradeId: string): Promise<BrokerMutationResponse> {
    const t = await this.prisma.trade.findFirst({ where: { id: tradeId, userId }, include: { instrument: true } });
    if (!t) throw notFound('Operación no encontrada');
    await this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, t.brokerId);
      const rest = await tx.trade.findMany({ where: { brokerId: t.brokerId, instrumentId: t.instrumentId, id: { not: t.id } } });
      this.replayOrReject(rest, t.instrument);
      const effect = tradeCashEffect(t).negated();
      if (b.cashBalance.plus(effect).lt(0)) throw new ConflictException('No se puede borrar: el efectivo de la casa de bolsa quedaría en negativo');
      await tx.trade.delete({ where: { id: t.id } });
      if (!effect.isZero()) await tx.broker.update({ where: { id: b.id }, data: { cashBalance: { increment: effect } } });
    });
    return this.mutation(userId, t.brokerId, 'Operación eliminada');
  }

  // ════════════════ Dividendos ════════════════

  /** Abona el neto al efectivo de la casa de bolsa. NO es ingreso hasta que se retira. */
  async createDividend(userId: string, brokerId: string, dto: CreateDividendDto, now: Date = new Date()): Promise<BrokerMutationResponse> {
    const date = dto.date ? this.past(dto.date, 'date', 'El dividendo', civilToday(now)) : civilToday(now);
    const net = D(dto.net);
    const withheld = D(dto.withheld ?? 0);
    const gross = dto.gross === undefined || dto.gross === null ? null : D(dto.gross);
    if (gross && gross.lt(net)) throw validationError('El bruto no puede ser menor que el neto');
    await this.prisma.$transaction(async (tx) => {
      await this.lockActive(tx, userId, brokerId);
      if (dto.instrument_id) await this.ownedInstrument(userId, dto.instrument_id, tx);
      await tx.dividend.create({ data: { userId, brokerId, instrumentId: dto.instrument_id ?? null, date, gross, withheld, net, note: dto.note ?? null } });
      await tx.broker.update({ where: { id: brokerId }, data: { cashBalance: { increment: net } } });
    });
    return this.mutation(userId, brokerId, `Dividendo registrado (${money(net)})`);
  }

  async removeDividend(userId: string, dividendId: string): Promise<BrokerMutationResponse> {
    const d = await this.prisma.dividend.findFirst({ where: { id: dividendId, userId } });
    if (!d) throw notFound('Dividendo no encontrado');
    await this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, d.brokerId);
      if (b.cashBalance.lt(d.net)) throw new ConflictException('No se puede borrar: el efectivo de la casa de bolsa quedaría en negativo');
      if ((await this.pendingOf(tx, d.brokerId)).lt(d.net)) throw new ConflictException('No se puede borrar: ese dividendo ya se retiró como rendimiento');
      // Fase 10b-1: si venía de un dividendo esperado, la ocurrencia vuelve a por confirmar.
      await tx.expectedDividendResolution.deleteMany({ where: { dividendId: d.id } });
      await tx.dividend.delete({ where: { id: d.id } });
      await tx.broker.update({ where: { id: b.id }, data: { cashBalance: { decrement: d.net } } });
    });
    return this.mutation(userId, d.brokerId, 'Dividendo eliminado');
  }

  // ════════════════ Precios ════════════════

  /** Precio manual: uno por instrumento y fecha; reemplaza al del proveedor ese día. */
  async setPrice(userId: string, instrumentId: string, dto: SetInstrumentPriceDto, now: Date = new Date()): Promise<InstrumentPriceDto> {
    const date = dto.date ? this.past(dto.date, 'date', 'El precio', civilToday(now)) : civilToday(now);
    await this.ownedInstrument(userId, instrumentId);
    const p = await this.prisma.instrumentPrice.upsert({
      where: { instrumentId_date: { instrumentId, date } },
      create: { userId, instrumentId, date, price: D(dto.price), source: 'manual' },
      update: { price: D(dto.price), source: 'manual' },
    });
    return priceDto(p);
  }

  async removePrice(userId: string, priceId: string): Promise<void> {
    const p = await this.prisma.instrumentPrice.findFirst({ where: { id: priceId, userId } });
    if (!p) throw notFound('Precio no encontrado');
    await this.prisma.instrumentPrice.delete({ where: { id: p.id } });
  }

  // ════════════════ Serialización ════════════════

  private positions(pf: Portfolio, b: BrokerBook): PositionDto[] {
    const list = [...b.positions.values()].map((p): PositionDto => {
      const instrument = pf.instruments.get(p.instrumentId)!;
      const lp = pf.lastPrice.get(p.instrumentId) ?? null;
      const open = p.titles.gt(0);
      const mv = marketValue(p, open && lp ? lp.price : null);
      const value = mv.value.toDecimalPlaces(2);
      const cost = p.cost.toDecimalPlaces(2);
      return {
        broker_id: b.broker.id,
        instrument: instrumentRef(instrument),
        titles: qty(p.titles),
        avg_cost: qty(avgCost(p)),
        cost_basis: money(cost),
        last_price: lp ? priceDto(lp) : null,
        priced: open ? mv.priced : false,
        market_value: money(open ? value : ZERO),
        unrealized_gain: open && mv.priced ? money(value.minus(cost)) : null,
        realized_gain: money(p.realized),
      };
    });
    return list.sort((x, y) => (Number(y.titles) > 0 ? 1 : 0) - (Number(x.titles) > 0 ? 1 : 0) || x.instrument.ticker.localeCompare(y.instrument.ticker));
  }

  private summary(pf: Portfolio, b: BrokerBook): BrokerSummary {
    const pos = this.positions(pf, b);
    const positionsValue = pos.reduce((a, p) => a.plus(p.market_value), ZERO);
    const pending = dividendsPending(b.dividendsNet, b.withdrawnYield);
    return {
      id: b.broker.id,
      name: b.broker.name,
      archived: b.broker.archivedAt !== null,
      note: b.broker.note,
      cash: money(b.broker.cashBalance),
      positions_value: money(positionsValue),
      total: money(b.broker.cashBalance.toDecimalPlaces(2).plus(positionsValue)),
      dividends_pending: money(pending.gt(0) ? pending : ZERO),
      realized_gain: money(pos.reduce((a, p) => a.plus(p.realized_gain), ZERO)),
      unrealized_gain: money(pos.reduce((a, p) => a.plus(p.unrealized_gain ?? 0), ZERO)),
      last_trade: b.lastTrade ? { date: dateStr(b.lastTrade.date), commission: fee(b.lastTrade.commission), vat: fee(b.lastTrade.vat) } : null,
      last_used_at: isoStr(b.lastUsedAt),
      has_history: b.historyCount > 0,
    };
  }

  private tradeDto(pf: Portfolio, b: BrokerBook, t: Trade): TradeDto {
    const r = b.results.get(t.id);
    return {
      id: t.id,
      broker_id: t.brokerId,
      instrument: instrumentRef(pf.instruments.get(t.instrumentId)!),
      side: t.side,
      date: dateStr(t.date),
      titles: qty(t.titles),
      price: qty(t.price),
      commission: fee(t.commission),
      vat: fee(t.vat),
      opening: t.opening,
      total: money(tradeTotal(t)),
      realized_gain: t.side === 'sell' && r?.realized ? money(r.realized) : null,
      note: t.note,
      created_at: isoStr(t.createdAt),
    };
  }

  private async mutation(userId: string, id: string, message: string): Promise<BrokerMutationResponse> {
    return this.mutationIn(this.prisma, userId, id, message);
  }

  /** Respuesta de un mutador leída con `db` (dentro de la tx cuando la guarda la idempotencia). */
  async mutationIn(db: Tx | PrismaService, userId: string, id: string, message: string): Promise<BrokerMutationResponse> {
    const pf = await loadPortfolio(db, userId);
    return { message, broker: this.summary(pf, pf.books.find((b) => b.broker.id === id)!) };
  }

  // ════════════════ Apoyo ════════════════

  private replayOrReject(trades: Parameters<typeof replayTrades>[0], instrument: Instrument): void {
    try {
      replayTrades(trades);
    } catch (e) {
      if (e instanceof OversellError) {
        throw validationError(`No puedes vender más ${instrument.ticker} de los que tienes: el ${dateStr(e.date)} tendrías ${qty(e.held)} y la venta es de ${qty(e.selling)}`);
      }
      throw e;
    }
  }

  private async pendingOf(tx: Tx, brokerId: string): Promise<Prisma.Decimal> {
    const [d, w] = await Promise.all([
      tx.dividend.aggregate({ where: { brokerId }, _sum: { net: true } }),
      tx.brokerCashMovement.aggregate({ where: { brokerId }, _sum: { yieldPart: true } }),
    ]);
    return dividendsPending(d._sum.net ?? ZERO, w._sum.yieldPart ?? ZERO);
  }

  private async findOrCreateInstrument(tx: Tx, userId: string, dto: CreateInstrumentDto, today: Date): Promise<Instrument> {
    const ticker = normTicker(dto.ticker);
    const market = dto.market ?? 'BMV';
    const existing = await tx.instrument.findUnique({ where: { userId_ticker_market: { userId, ticker, market } } });
    if (existing) return existing; // ya en el catálogo: sus dividendos se editan aparte
    const div = dividendData(dto, null, today) as Prisma.InstrumentUncheckedCreateInput;
    return tx.instrument.create({ data: { ...div, userId, ticker, market, name: dto.name?.trim() || null, type: dto.type ?? 'stock' } });
  }

  private async owned(userId: string, id: string): Promise<Broker> {
    const b = await this.prisma.broker.findFirst({ where: { id, userId } });
    if (!b) throw notFound('Casa de bolsa no encontrada');
    return b;
  }

  private async ownedInstrument(userId: string, id: string, db: Tx | PrismaService = this.prisma): Promise<Instrument> {
    const i = await db.instrument.findFirst({ where: { id, userId } });
    if (!i) throw notFound('Instrumento no encontrado');
    return i;
  }

  private async lock(tx: Tx, id: string): Promise<Broker> {
    await tx.$queryRaw`SELECT id FROM brokers WHERE id = ${id} FOR UPDATE`;
    return tx.broker.findUniqueOrThrow({ where: { id } });
  }

  private async lockActive(tx: Tx, userId: string, id: string): Promise<Broker> {
    const owned = await tx.broker.findFirst({ where: { id, userId }, select: { id: true } });
    if (!owned) throw notFound('Casa de bolsa no encontrada');
    const b = await this.lock(tx, id);
    if (b.archivedAt) throw new ConflictException(`La casa de bolsa "${b.name}" está archivada`);
    return b;
  }

  private async activeAccount(tx: Tx, userId: string, accountId: string): Promise<void> {
    const a = await tx.debitAccount.findFirst({ where: { id: accountId, userId, isSubAccount: false } });
    if (!a) throw notFound('Cuenta no encontrada');
    if (a.archivedAt) throw accountArchived(`La cuenta "${a.name}" está archivada`);
  }

  private past(value: string, field: string, what: string, today: Date): Date {
    let d: Date;
    try {
      d = parseCivilDateOnly(value);
    } catch {
      throw validationError(`${field} debe ser una fecha válida (YYYY-MM-DD)`);
    }
    if (d.getTime() > today.getTime()) throw validationError(`${what} no puede ser futura`);
    return d;
  }
}

/** Clave de pizarra normalizada (mayúsculas, sin espacios): "walmex *" → "WALMEX*". */
export const normTicker = (t: string): string => t.replace(/\s+/g, '').toUpperCase();
