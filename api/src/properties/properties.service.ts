import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, type Property as PropertyRow, type PropertyValuation as ValuationRow, type RentalContract as ContractRow } from '@prisma/client';
import type {
  CreatePropertyRequest,
  CreateRentalContractRequest,
  CreateValuationRequest,
  EndRentalContractRequest,
  PropertiesResponse,
  Property,
  PropertyAccountRef,
  PropertyDetailResponse,
  PropertyExpenseItem,
  PropertyRentItem,
  ReceiveDepositRequest,
  RentalContract,
  ReturnDepositRequest,
  SellPropertyRequest,
  UpdatePropertyRequest,
  UpdateRentalContractRequest,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { TEMPLATE_INCLUDE } from '../recurring/recurring.serializers';
import { accountArchived, notFound, validationError } from '../common/rejection';
import { dateStr, isoStr, money } from '../common/serialize';
import { addDays, civilToday, parseCivilDateOnly } from '../common/timezone';
import { currentValuation, depositHeld, equityOf, profitability, rentGeneratedThrough, rentSchedule, ZERO } from './property-calc';
import { loanOutstandingById } from './property-ledger';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — inmuebles, avalúos, contratos de renta y depósitos en garantía.
//  - Compra (salida opcional), venta y depósitos: NO son ingreso ni gasto
//    (tipos propios de débito). Lo retenido de un depósito = ingreso "Rentas".
//  - La renta es una plantilla `debit_deposit` "Rentas" ligada al contrato que
//    SIEMPRE se confirma (CHECK recurring_templates_rental_chk).
//  - Un inmueble con historia no se borra; vender no se deshace.
// ─────────────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

const PROPERTY_INCLUDE = {
  valuations: true,
  purchaseAccount: true,
  saleAccount: true,
  contracts: { include: { account: true, templates: { select: { id: true } } } },
  loans: { select: { id: true, lender: true, status: true } },
  _count: { select: { debitTransactions: true, creditTransactions: true } },
} as const;
type PropertyWithRefs = Prisma.PropertyGetPayload<{ include: typeof PROPERTY_INCLUDE }>;
type ContractWithRefs = ContractRow & { account: { id: string; name: string; archivedAt: Date | null }; templates: { id: string }[] };

const accountRef = (a: { id: string; name: string; archivedAt: Date | null } | null): PropertyAccountRef | null =>
  a ? { id: a.id, name: a.name, archived: a.archivedAt !== null } : null;

@Injectable()
export class PropertiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly occurrences: RecurringOccurrencesService,
  ) {}

  // ════════════════ Lecturas ════════════════

  async list(userId: string): Promise<PropertiesResponse> {
    const rows = await this.prisma.property.findMany({ where: { userId }, include: PROPERTY_INCLUDE });
    const outstanding = await loanOutstandingById(this.prisma, rows.flatMap((r) => r.loans.map((l) => l.id)));
    const items = rows.map((r) => this.serialize(r, outstanding));
    items.sort((a, b) =>
      a.status !== b.status ? (a.status === 'active' ? -1 : 1) : a.status === 'active' ? a.name.localeCompare(b.name, 'es') : (b.sold_at ?? '').localeCompare(a.sold_at ?? ''),
    );
    const active = items.filter((i) => i.status === 'active');
    const sum = (f: (p: Property) => string, list = active) => money(list.reduce((a, p) => a.plus(f(p)), ZERO));
    return {
      items,
      totals: {
        value: sum((p) => p.current_value),
        loans_outstanding: sum((p) => p.loans_outstanding),
        equity: sum((p) => p.equity),
        deposits_held: sum((p) => p.deposits_held, items),
        active_count: active.length,
      },
    };
  }

  async detail(userId: string, id: string, period: { from?: string; to?: string } = {}, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const row = await this.owned(userId, id);
    const loanIds = row.loans.map((l) => l.id);
    const outstanding = await loanOutstandingById(this.prisma, loanIds);
    const property = this.serialize(row, outstanding);
    const today = civilToday(now);
    const to = period.to ? this.date(period.to, 'to') : today;
    const from = period.from ? this.date(period.from, 'from') : addDays(new Date(Date.UTC(to.getUTCFullYear() - 1, to.getUTCMonth(), to.getUTCDate())), 1);
    if (from.getTime() > to.getTime()) throw validationError('El periodo debe empezar antes de terminar');

    const templateIds = row.contracts.flatMap((c) => c.templates.map((t) => t.id));
    const contractOfTemplate = new Map(row.contracts.flatMap((c) => c.templates.map((t) => [t.id, c.id] as const)));
    const occs = templateIds.length
      ? await this.prisma.recurringOccurrence.findMany({
          where: { templateId: { in: templateIds }, status: { in: ['por_confirmar', 'confirmada', 'omitida'] } },
          orderBy: { dueDate: 'desc' },
          take: 240,
        })
      : [];
    const rents: PropertyRentItem[] = occs.map((o) => ({
      contract_id: contractOfTemplate.get(o.templateId)!,
      template_id: o.templateId,
      due_date: dateStr(o.dueDate)!,
      status: o.status as PropertyRentItem['status'],
      amount: o.status === 'confirmada' ? money(o.amount) : null,
      movement_date: dateStr(o.movementDate),
    }));

    const expenses = await this.expenseItems(userId, id);
    const inPeriod = (d: string) => d >= dateStr(from)! && d <= dateStr(to)!;
    const rentRows = await this.prisma.debitTransaction.findMany({
      where: { userId, propertyId: id, type: 'deposit', transactionDate: { gte: from, lte: to } },
      select: { amount: true },
    });
    const rentsTotal = rentRows.reduce((a, r) => a.plus(r.amount), ZERO);
    const expensesTotal = expenses.filter((e) => inPeriod(e.date)).reduce((a, e) => a.plus(e.amount), ZERO);
    const value = currentValuation(row.valuations)?.value ?? null;
    const p = profitability({ rents: rentsTotal, expenses: expensesTotal, value: property.status === 'active' ? value : null, from, to });

    const loans = loanIds.length ? await this.prisma.loan.findMany({ where: { id: { in: loanIds } }, orderBy: { createdAt: 'asc' } }) : [];
    return {
      property,
      valuations: [...row.valuations].sort((a, b) => a.date.getTime() - b.date.getTime() || a.createdAt.getTime() - b.createdAt.getTime()).map((v) => this.serializeValuation(v)),
      loans: loans.map((l) => ({ id: l.id, name: l.lender, status: l.status, outstanding: money(outstanding.get(l.id) ?? ZERO) })),
      contracts: [...row.contracts]
        .sort((a, b) => (a.status === b.status ? b.startDate.getTime() - a.startDate.getTime() : a.status === 'active' ? -1 : 1))
        .map((c) => this.serializeContract(c)),
      rents,
      expenses,
      profitability: {
        from: dateStr(from)!,
        to: dateStr(to)!,
        days: p.days,
        rents: money(rentsTotal),
        expenses: money(expensesTotal),
        net: money(p.net),
        annual_yield: p.annualYield ? p.annualYield.toFixed(2) : null,
      },
    };
  }

  /** Paquete de sincronización (= GET /api/properties + GET /api/properties/:id de cada uno). */
  async syncSection(userId: string, now: Date = new Date()): Promise<{ list: PropertiesResponse; details: Record<string, PropertyDetailResponse> }> {
    const list = await this.list(userId);
    const details: Record<string, PropertyDetailResponse> = {};
    for (const p of list.items) details[p.id] = await this.detail(userId, p.id, {}, now);
    return { list, details };
  }

  // Gastos ligados: débito (operación = un gasto) y tarjeta, por fecha descendente.
  private async expenseItems(userId: string, propertyId: string): Promise<PropertyExpenseItem[]> {
    const debit = await this.prisma.debitTransaction.findMany({
      where: { userId, propertyId, type: 'expense' },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
    });
    const byOp = new Map<string, PropertyExpenseItem>();
    const out: PropertyExpenseItem[] = [];
    for (const r of debit) {
      const prev = r.operationId ? byOp.get(r.operationId) : undefined;
      if (prev) {
        prev.amount = money(D(prev.amount).plus(r.amount));
        continue;
      }
      const item: PropertyExpenseItem = { source: 'debit', id: r.id, date: dateStr(r.transactionDate)!, description: r.description, amount: money(r.amount), category: r.category };
      if (r.operationId) byOp.set(r.operationId, item);
      out.push(item);
    }
    const credit = await this.prisma.creditTransaction.findMany({ where: { userId, propertyId }, orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }] });
    for (const r of credit) out.push({ source: 'credit', id: r.id, date: dateStr(r.transactionDate)!, description: r.description, amount: money(r.amount), category: r.category });
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }

  // ════════════════ Inmuebles ════════════════

  async create(userId: string, dto: CreatePropertyRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const today = civilToday(now);
    const name = this.text(dto.name, 'Indica el nombre del inmueble', 120);
    const purchaseDate = this.past(dto.purchase_date, 'purchase_date', 'La fecha de compra', today);
    const valDate = dto.initial_valuation.date ? this.past(dto.initial_valuation.date, 'initial_valuation.date', 'El avalúo inicial', today) : purchaseDate;
    const id = await this.prisma.$transaction(async (tx) => {
      const p = await tx.property.create({
        data: {
          userId,
          name,
          type: dto.type,
          location: dto.location?.trim() || null,
          purchaseDate,
          purchasePrice: D(dto.purchase_price),
          purchaseAccountId: dto.outflow ? dto.outflow.account_id : null,
          purchaseOutflow: dto.outflow ? D(dto.outflow.amount) : null,
          note: dto.note?.trim() || null,
        },
      });
      await tx.propertyValuation.create({
        data: {
          userId,
          propertyId: p.id,
          date: valDate,
          value: D(dto.initial_valuation.value),
          source: dto.initial_valuation.source ?? 'appraisal',
          note: dto.initial_valuation.note?.trim() || null,
          isInitial: true,
        },
      });
      if (dto.outflow) {
        await this.activeAccount(tx, userId, dto.outflow.account_id);
        await this.accounts.applyPropertyMovementInTx(tx, userId, dto.outflow.account_id, D(dto.outflow.amount), `Compra de inmueble: ${name}`.slice(0, 255), purchaseDate, 'property_purchase', { propertyId: p.id });
      }
      return p.id;
    });
    return this.detail(userId, id, {}, now);
  }

  async update(userId: string, id: string, dto: UpdatePropertyRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    await this.owned(userId, id);
    const data: Prisma.PropertyUpdateInput = {};
    if (dto.name !== undefined) data.name = this.text(dto.name, 'Indica el nombre del inmueble', 120);
    if (dto.type !== undefined) data.type = dto.type;
    if (dto.location !== undefined) data.location = dto.location?.trim() || null;
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    await this.prisma.property.update({ where: { id }, data });
    return this.detail(userId, id, {}, now);
  }

  /** Solo sin historia (el avalúo inicial y nada vinculado); si no → 409. */
  async remove(userId: string, id: string): Promise<void> {
    const row = await this.owned(userId, id);
    if (this.hasHistory(row)) throw new ConflictException('El inmueble tiene historia (avalúos, contratos, préstamos o movimientos): no se borra');
    await this.prisma.$transaction([this.prisma.propertyValuation.deleteMany({ where: { propertyId: id } }), this.prisma.property.delete({ where: { id } })]);
  }

  async addValuation(userId: string, id: string, dto: CreateValuationRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const row = await this.owned(userId, id);
    if (row.status !== 'active') throw new ConflictException('El inmueble ya está vendido');
    const date = this.past(dto.date, 'date', 'El avalúo', civilToday(now));
    if (date.getTime() < row.purchaseDate.getTime()) throw validationError('El avalúo no puede ser anterior a la compra');
    await this.prisma.propertyValuation.create({
      data: { userId, propertyId: id, date, value: D(dto.value), source: dto.source ?? 'appraisal', note: dto.note?.trim() || null },
    });
    return this.detail(userId, id, {}, now);
  }

  /** Borra un avalúo capturado por error (el inicial no). */
  async removeValuation(userId: string, id: string, valuationId: string, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const row = await this.owned(userId, id);
    const v = row.valuations.find((x) => x.id === valuationId);
    if (!v) throw notFound('Avalúo no encontrado');
    if (v.isInitial) throw new ConflictException('El avalúo inicial no se borra: agrega uno nuevo para cambiar el valor');
    if (row.status !== 'active') throw new ConflictException('El inmueble ya está vendido');
    await this.prisma.propertyValuation.delete({ where: { id: valuationId } });
    return this.detail(userId, id, {}, now);
  }

  /** Venta (no se deshace): entrada `property_sale` (no es ingreso); termina los contratos activos. */
  async sell(userId: string, id: string, dto: SellPropertyRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const today = civilToday(now);
    const date = this.past(dto.date, 'date', 'La venta', today);
    await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ status: string; name: string; purchase_date: Date }[]>`
        SELECT status::text AS status, name, purchase_date FROM properties WHERE id = ${id} AND user_id = ${userId} FOR UPDATE`;
      if (!locked) throw notFound('Inmueble no encontrado');
      if (locked.status !== 'active') throw new ConflictException('El inmueble ya está vendido');
      if (date.getTime() < locked.purchase_date.getTime()) throw validationError('La venta no puede ser anterior a la compra');
      await this.activeAccount(tx, userId, dto.account_id);
      await this.accounts.applyPropertyMovementInTx(tx, userId, dto.account_id, D(dto.price), `Venta de inmueble: ${locked.name}`.slice(0, 255), date, 'property_sale', { propertyId: id });
      await tx.property.update({ where: { id }, data: { status: 'sold', soldAt: date, salePrice: D(dto.price), saleAccountId: dto.account_id } });
      const active = await tx.rentalContract.findMany({ where: { propertyId: id, status: 'active' } });
      for (const c of active) await this.endInTx(tx, c, date.getTime() < c.startDate.getTime() ? c.startDate : date);
    });
    return this.detail(userId, id, {}, now);
  }

  /** PUT /api/loans/:id/property — vincula (o desvincula) un préstamo RECIBIDO. */
  async linkLoan(userId: string, loanId: string, propertyId: string | null): Promise<{ loan_id: string; property_id: string | null }> {
    const loan = await this.prisma.loan.findFirst({ where: { id: loanId, userId } });
    if (!loan) throw notFound('Préstamo no encontrado');
    if (propertyId !== null) {
      const p = await this.prisma.property.findFirst({ where: { id: propertyId, userId } });
      if (!p) throw notFound('Inmueble no encontrado');
      if (p.status !== 'active' && loan.propertyId !== propertyId) throw new ConflictException('El inmueble ya está vendido');
    }
    await this.prisma.loan.update({ where: { id: loanId }, data: { propertyId } });
    return { loan_id: loanId, property_id: propertyId };
  }

  // ════════════════ Contratos de renta ════════════════

  async createContract(userId: string, propertyId: string, dto: CreateRentalContractRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const today = civilToday(now);
    const tenant = this.text(dto.tenant, 'Indica el inquilino', 120);
    const start = this.date(dto.start_date, 'start_date');
    const end = dto.end_date ? this.date(dto.end_date, 'end_date') : null;
    if (end && end.getTime() < start.getTime()) throw validationError('El fin del contrato debe ser posterior al inicio');
    if (!Number.isInteger(dto.payment_day) || dto.payment_day < 1 || dto.payment_day > 31) throw validationError('El día de pago va del 1 al 31');
    const { first, anchor } = rentSchedule(start, dto.payment_day, today);
    const contractId = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ status: string; name: string }[]>`
        SELECT status::text AS status, name FROM properties WHERE id = ${propertyId} AND user_id = ${userId} FOR UPDATE`;
      if (!locked) throw notFound('Inmueble no encontrado');
      if (locked.status !== 'active') throw new ConflictException('El inmueble ya está vendido');
      if (await tx.rentalContract.count({ where: { propertyId, status: 'active' } })) throw new ConflictException('El inmueble ya tiene un contrato vigente: termínalo antes de crear otro');
      await this.activeAccount(tx, userId, dto.account_id);
      const c = await tx.rentalContract.create({
        data: {
          userId,
          propertyId,
          tenant,
          amount: D(dto.amount),
          paymentDay: dto.payment_day,
          accountId: dto.account_id,
          startDate: start,
          endDate: end,
          depositAmount: dto.deposit_amount ? D(dto.deposit_amount) : null,
          note: dto.note?.trim() || null,
        },
      });
      // Renta = depósito "Rentas" que SIEMPRE se confirma (nunca automática).
      await tx.recurringTemplate.create({
        data: {
          userId,
          kind: 'debit_deposit',
          rentalContractId: c.id,
          accountId: dto.account_id,
          description: `Renta: ${locked.name}`.slice(0, 255),
          amount: D(dto.amount),
          incomeCategory: 'RENTAS',
          frequency: 'monthly',
          startDate: anchor,
          endType: end ? 'date' : 'none',
          endDate: end,
          mode: 'confirm',
          generatedThrough: rentGeneratedThrough(today, first),
        },
      });
      return c.id;
    });
    const t = await this.prisma.recurringTemplate.findFirstOrThrow({ where: { rentalContractId: contractId }, include: TEMPLATE_INCLUDE });
    await this.occurrences.generateTemplate(t, today);
    return this.detail(userId, propertyId, {}, now);
  }

  /** Monto y fin rigen para lo futuro (las rentas ya registradas no cambian). */
  async updateContract(userId: string, id: string, dto: UpdateRentalContractRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const c = await this.ownedContract(userId, id);
    if (c.status !== 'active') throw new ConflictException('El contrato ya terminó');
    const data: Prisma.RentalContractUpdateInput = {};
    const tpl: Prisma.RecurringTemplateUpdateManyMutationInput = {};
    if (dto.tenant !== undefined) data.tenant = this.text(dto.tenant, 'Indica el inquilino', 120);
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    if (dto.amount !== undefined) {
      data.amount = D(dto.amount);
      tpl.amount = D(dto.amount);
    }
    if (dto.end_date !== undefined) {
      const end = dto.end_date ? this.date(dto.end_date, 'end_date') : null;
      if (end && end.getTime() < c.startDate.getTime()) throw validationError('El fin del contrato debe ser posterior al inicio');
      data.endDate = end;
      tpl.endType = end ? 'date' : 'none';
      tpl.endDate = end;
    }
    await this.prisma.$transaction([
      this.prisma.rentalContract.update({ where: { id }, data }),
      this.prisma.recurringTemplate.updateMany({ where: { rentalContractId: id }, data: tpl }),
    ]);
    return this.detail(userId, c.propertyId, {}, now);
  }

  async endContract(userId: string, id: string, dto: EndRentalContractRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const c = await this.ownedContract(userId, id);
    if (c.status !== 'active') throw new ConflictException('El contrato ya terminó');
    const date = this.past(dto.date, 'date', 'El fin del contrato', civilToday(now));
    if (date.getTime() < c.startDate.getTime()) throw validationError('El fin del contrato debe ser posterior al inicio');
    await this.prisma.$transaction((tx) => this.endInTx(tx, c, date));
    return this.detail(userId, c.propertyId, {}, now);
  }

  // Termina el contrato en `date`: la plantilla deja de generar después y las
  // ocurrencias por confirmar posteriores quedan omitidas (las anteriores siguen confirmables).
  private async endInTx(tx: Tx, c: ContractRow, date: Date): Promise<void> {
    await tx.rentalContract.update({ where: { id: c.id }, data: { status: 'ended', endedAt: date, endDate: date } });
    await tx.recurringTemplate.updateMany({ where: { rentalContractId: c.id }, data: { endType: 'date', endDate: date } });
    await tx.recurringOccurrence.updateMany({
      where: { template: { rentalContractId: c.id }, status: 'por_confirmar', dueDate: { gt: date } },
      data: { status: 'omitida', resolvedAt: new Date(), failureCode: null, failureMessage: null },
    });
  }

  // ════════════════ Depósito en garantía ════════════════

  /** Entra a la cuenta (`security_deposit_in`) y queda como pasivo. */
  async receiveDeposit(userId: string, id: string, dto: ReceiveDepositRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const date = this.past(dto.date, 'date', 'El depósito', civilToday(now));
    const c = await this.ownedContract(userId, id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockContract(tx, id);
      if (locked.depositReceived) throw new ConflictException('El depósito en garantía ya se registró');
      const accountId = dto.account_id ?? c.accountId;
      await this.activeAccount(tx, userId, accountId);
      await this.accounts.applyPropertyMovementInTx(tx, userId, accountId, D(dto.amount), `Depósito en garantía: ${c.tenant}`.slice(0, 255), date, 'security_deposit_in', {
        propertyId: c.propertyId,
        rentalContractId: id,
      });
      await tx.rentalContract.update({ where: { id }, data: { depositReceived: D(dto.amount), depositReceivedAt: date } });
    });
    return this.detail(userId, c.propertyId, {}, now);
  }

  /**
   * Devuelve todo o parte. Movimientos (una operación): sale TODO lo recibido
   * (`security_deposit_out`, saldo el pasivo) y entra lo retenido como depósito
   * "Rentas" (ingreso); el efecto neto en la cuenta = lo devuelto.
   */
  async returnDeposit(userId: string, id: string, dto: ReturnDepositRequest, now: Date = new Date()): Promise<PropertyDetailResponse> {
    const date = this.past(dto.date, 'date', 'La devolución', civilToday(now));
    const c = await this.ownedContract(userId, id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockContract(tx, id);
      if (!locked.depositReceived || !locked.depositReceivedAt) throw new ConflictException('No hay un depósito en garantía recibido');
      if (locked.depositSettledAt) throw new ConflictException('El depósito en garantía ya se devolvió');
      if (date.getTime() < locked.depositReceivedAt.getTime()) throw validationError('La devolución no puede ser anterior a la recepción');
      const received = locked.depositReceived;
      const returned = D(dto.returned);
      if (returned.gt(received)) throw validationError(`No puedes devolver más de lo recibido (${money(received)})`);
      const retained = received.minus(returned);
      const accountId = dto.account_id ?? c.accountId;
      await this.activeAccount(tx, userId, accountId);
      const link = { propertyId: c.propertyId, rentalContractId: id, ...(retained.gt(0) ? { operationId: randomUUID() } : {}) };
      // Primero lo retenido (entra) y luego la salida completa: PF1 no se queda corto.
      if (retained.gt(0)) await this.accounts.applyPropertyMovementInTx(tx, userId, accountId, retained, `Depósito retenido: ${c.tenant}`.slice(0, 255), date, 'rent_retained', link);
      await this.accounts.applyPropertyMovementInTx(tx, userId, accountId, received, `Devolución de depósito: ${c.tenant}`.slice(0, 255), date, 'security_deposit_out', link);
      await tx.rentalContract.update({ where: { id }, data: { depositSettledAt: date, depositReturned: returned, depositRetained: retained } });
    });
    return this.detail(userId, c.propertyId, {}, now);
  }

  // ════════════════ Apoyo ════════════════

  private async owned(userId: string, id: string): Promise<PropertyWithRefs> {
    const r = await this.prisma.property.findFirst({ where: { id, userId }, include: PROPERTY_INCLUDE });
    if (!r) throw notFound('Inmueble no encontrado');
    return r;
  }

  private async ownedContract(userId: string, id: string): Promise<ContractRow> {
    const c = await this.prisma.rentalContract.findFirst({ where: { id, userId } });
    if (!c) throw notFound('Contrato no encontrado');
    return c;
  }

  private async lockContract(tx: Tx, id: string): Promise<ContractRow> {
    await tx.$queryRaw`SELECT id FROM rental_contracts WHERE id = ${id} FOR UPDATE`;
    return tx.rentalContract.findUniqueOrThrow({ where: { id } });
  }

  private async activeAccount(tx: Tx, userId: string, accountId: string): Promise<void> {
    const a = await tx.debitAccount.findFirst({ where: { id: accountId, userId, isSubAccount: false } });
    if (!a) throw notFound('Cuenta no encontrada');
    if (a.archivedAt) throw accountArchived(`La cuenta "${a.name}" está archivada`);
  }

  private hasHistory(r: PropertyWithRefs): boolean {
    return (
      r.valuations.length > 1 ||
      r.contracts.length > 0 ||
      r.loans.length > 0 ||
      r._count.debitTransactions > 0 ||
      r._count.creditTransactions > 0 ||
      r.status !== 'active'
    );
  }

  private date(value: string, field: string): Date {
    try {
      return parseCivilDateOnly(value);
    } catch {
      throw validationError(`${field} debe ser una fecha válida (YYYY-MM-DD)`);
    }
  }

  private past(value: string, field: string, what: string, today: Date): Date {
    const d = this.date(value, field);
    if (d.getTime() > today.getTime()) throw validationError(`${what} no puede ser futura`);
    return d;
  }

  private text(v: string, message: string, max: number): string {
    const t = v?.trim() ?? '';
    if (!t) throw validationError(message);
    return t.slice(0, max);
  }

  private serializeValuation(v: ValuationRow) {
    return { id: v.id, date: dateStr(v.date)!, value: money(v.value), source: v.source, note: v.note, is_initial: v.isInitial };
  }

  private serializeContract(c: ContractWithRefs): RentalContract {
    return {
      id: c.id,
      property_id: c.propertyId,
      tenant: c.tenant,
      amount: money(c.amount),
      payment_day: c.paymentDay,
      account: accountRef(c.account)!,
      start_date: dateStr(c.startDate)!,
      end_date: dateStr(c.endDate),
      status: c.status,
      ended_at: dateStr(c.endedAt),
      template_id: c.templates[0]?.id ?? null,
      deposit: {
        amount: c.depositAmount ? money(c.depositAmount) : null,
        received_at: dateStr(c.depositReceivedAt),
        received: c.depositReceived ? money(c.depositReceived) : null,
        settled_at: dateStr(c.depositSettledAt),
        returned: c.depositReturned ? money(c.depositReturned) : null,
        retained: c.depositRetained ? money(c.depositRetained) : null,
        held: money(depositHeld(c)),
      },
      note: c.note,
    };
  }

  private serialize(r: PropertyWithRefs, outstanding: Map<string, Prisma.Decimal>): Property {
    const cur = currentValuation(r.valuations);
    const value = cur?.value ?? ZERO;
    const loans = r.loans.reduce((a, l) => a.plus(outstanding.get(l.id) ?? ZERO), ZERO);
    const active = r.contracts.find((c) => c.status === 'active') ?? null;
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      location: r.location,
      purchase_date: dateStr(r.purchaseDate)!,
      purchase_price: money(r.purchasePrice),
      purchase_outflow: r.purchaseOutflow ? money(r.purchaseOutflow) : null,
      purchase_account: accountRef(r.purchaseAccount),
      status: r.status,
      sold_at: dateStr(r.soldAt),
      sale_price: r.salePrice ? money(r.salePrice) : null,
      sale_account: accountRef(r.saleAccount),
      gain: r.salePrice ? money(r.salePrice.minus(r.purchasePrice)) : null,
      current_value: money(value),
      current_value_date: dateStr(cur?.date ?? r.purchaseDate)!,
      loans_outstanding: money(loans),
      equity: money(equityOf(value, loans)),
      active_contract: active ? this.serializeContract(active) : null,
      deposits_held: money(r.contracts.reduce((a, c) => a.plus(depositHeld(c)), ZERO)),
      has_history: this.hasHistory(r),
      note: r.note,
      created_at: isoStr(r.createdAt)!,
    };
  }
}

export type { PropertyRow };
