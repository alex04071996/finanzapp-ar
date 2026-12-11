import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StatsService } from '../stats/stats.service';
import { BudgetService } from '../budget/budget.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { PlansService } from '../plans/plans.service';
import { ProjectionService } from '../projection/projection.service';
import { SummaryService } from '../summary/summary.service';
import { MovementsService } from '../movements/movements.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { RecurringTemplatesService } from '../recurring/recurring-templates.service';
import { LoansService } from '../loans/loans.service';
import { LoansGivenService } from '../loans/loans-given.service';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { PropertiesService } from './properties.service';
import { PropertiesExportService } from './properties-export.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — inmuebles contra la BD de DESARROLLO con un usuario desechable
// `zz_prop_*`: el alta no mueve la posición neta; capital = avalúo − hipoteca;
// la renta (plantilla "Rentas", siempre confirmar) es ingreso y se proyecta por
// contrato SIN doble conteo; el depósito en garantía no es ingreso y se resta del
// patrimonio; la venta no es ingreso (ganancia informativa) y cierra el contrato.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_prop_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-11-20');
const D = (v: string | number) => new Prisma.Decimal(v);

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Fase 10a-2 — inmuebles, rentas y patrimonio total (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const cycles = new CyclesService(prisma, accounts);
  const notifications = new NotificationsService(prisma);
  const stats = new StatsService(prisma);
  const config = new InstanceConfigService(prisma, events);
  const budget = new BudgetService(prisma, stats, notifications, config);
  const plans = new PlansService(prisma, notifications);
  const projection = new ProjectionService(prisma, stats, plans);
  const summary = new SummaryService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const tpl = new RecurringTemplatesService(prisma, notifications, occ);
  const loans = new LoansService(prisma, accounts, occ, new LoansGivenService(prisma, accounts));
  const props = new PropertiesService(prisma, accounts, occ);
  const exporter = new PropertiesExportService(props, config);
  let userId = '';
  let cashId = '';
  let propertyId = '';
  let contractId = '';
  let templateId = '';

  const balance = async () => (await prisma.debitAccount.findUniqueOrThrow({ where: { id: cashId } })).currentBalance.toFixed(2);
  const dep = (amount: number, day: string, category = 'NOMINA') =>
    debitTx.create(userId, { account_id: cashId, type: 'deposit', amount, description: 'nómina', transaction_date: day, category } as CreateDebitTransactionDto);

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Nómina prop', type: AccountType.cash, initial_balance: 0 })).id;
    await prisma.debitTransaction.deleteMany({ where: { userId } });
    await prisma.debitAccount.update({ where: { id: cashId }, data: { currentBalance: 0 } });
    for (const m of ['2026-08', '2026-09', '2026-10']) await dep(30000, `${m}-01`);
  });
  async function cleanup(id: string) {
    await prisma.loanPayment.deleteMany({ where: { userId: id } });
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.creditTransaction.deleteMany({ where: { userId: id } });
    await prisma.recurringOccurrence.deleteMany({ where: { template: { userId: id } } });
    await prisma.recurringTemplate.deleteMany({ where: { userId: id } });
    await prisma.loan.deleteMany({ where: { userId: id } });
    await prisma.rentalContract.deleteMany({ where: { userId: id } });
    await prisma.propertyValuation.deleteMany({ where: { userId: id } });
    await prisma.property.deleteMany({ where: { userId: id } });
    await prisma.monthlySnapshot.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('alta con avalúo inicial: la posición neta NO cambia; entra al nivel no financiero y al patrimonio total', async () => {
    const s0 = await summary.getSnapshot(userId);
    const d = await props.create(
      userId,
      { name: 'Depa Centro', type: 'departamento', location: 'Centro', purchase_date: '2025-06-01', purchase_price: 1_400_000, initial_valuation: { value: 1_400_000 } },
      NOW,
    );
    propertyId = d.property.id;
    expect(d.property).toMatchObject({ status: 'active', current_value: '1400000.00', current_value_date: '2025-06-01', equity: '1400000.00', has_history: false, purchase_outflow: null });
    expect(d.valuations).toEqual([expect.objectContaining({ is_initial: true, source: 'appraisal', value: '1400000.00' })]);
    expect(await balance()).toBe('90000.00'); // sin salida registrada
    const s1 = await summary.getSnapshot(userId);
    expect(s1.net_position).toBe(s0.net_position);
    expect(s1.liquidity!.non_financial).toBe('1400000.00');
    expect(s1.net_worth).toMatchObject({ total: D(s0.net_worth!.total).plus(1_400_000).toFixed(2), properties: '1400000.00', deposits_held: '0.00' });
    // Segundo avalúo: el valor vigente es el más reciente.
    const v2 = await props.addValuation(userId, propertyId, { date: '2026-06-01', value: 1_500_000, source: 'own_estimate' }, NOW);
    expect(v2.property.current_value).toBe('1500000.00');
    expect(v2.valuations.map((v) => v.value)).toEqual(['1400000.00', '1500000.00']);
    expect(await status(props.addValuation(userId, propertyId, { date: '2025-01-01', value: 1 }, NOW))).toBe(400); // antes de la compra
    expect(await status(props.removeValuation(userId, propertyId, d.valuations[0]!.id, NOW))).toBe(409); // el inicial no
  });

  it('préstamo vinculado: avalúo 1 500 000 − hipoteca con saldo 900 000 → capital 600 000', async () => {
    const loan = await loans.create(
      userId,
      { kind: 'mortgage', lender: 'Banco Hipoteca', principal: 900_000, annual_rate: 10, term_payments: 240, frequency: 'monthly', first_payment_date: '2027-01-15', disbursement_date: '2026-11-01', account_id: cashId, register_disbursement: false },
      NOW,
    );
    await props.linkLoan(userId, loan.id, propertyId);
    const d = await props.detail(userId, propertyId, {}, NOW);
    expect(d.property).toMatchObject({ loans_outstanding: '900000.00', equity: '600000.00' });
    expect(d.loans).toEqual([expect.objectContaining({ name: 'Banco Hipoteca', outstanding: '900000.00' })]);
    expect((await summary.getSnapshot(userId)).net_worth!.loans_received).toBe('900000.00');
  });

  it('contrato con depósito de 8 000: la plantilla es un depósito "Rentas" que SIEMPRE se confirma; el depósito se resta completo del patrimonio', async () => {
    const d = await props.createContract(
      userId,
      propertyId,
      { tenant: 'Ana', amount: 8000, payment_day: 20, account_id: cashId, start_date: '2026-11-01', end_date: '2027-10-31', deposit_amount: 8000 },
      NOW,
    );
    const c = d.contracts[0]!;
    contractId = c.id;
    templateId = c.template_id!;
    const t = await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: templateId } });
    expect(t).toMatchObject({ kind: 'debit_deposit', mode: 'confirm', incomeCategory: 'RENTAS', frequency: 'monthly', endType: 'date' });
    expect(t.amount!.toFixed(2)).toBe('8000.00');
    // CHECK: nunca automática.
    await expect(prisma.recurringTemplate.update({ where: { id: templateId }, data: { mode: 'auto' } })).rejects.toThrow();
    // Se gestiona desde el contrato, no desde Recurrentes.
    expect(await status(tpl.update(userId, templateId, { description: 'x' }, NOW))).toBe(400);
    expect(await status(tpl.remove(userId, templateId))).toBe(400);
    expect(await status(props.createContract(userId, propertyId, { tenant: 'Otro', amount: 1, payment_day: 1, account_id: cashId, start_date: '2026-11-01' }, NOW))).toBe(409);

    const before = await summary.getSnapshot(userId);
    const bal = await balance();
    const r = await props.receiveDeposit(userId, contractId, { date: '2026-11-02', amount: 8000 }, NOW);
    expect(r.contracts[0]!.deposit).toMatchObject({ received: '8000.00', held: '8000.00' });
    expect(await balance()).toBe(D(bal).plus(8000).toFixed(2));
    const after = await summary.getSnapshot(userId);
    expect(after.net_worth).toMatchObject({ deposits_held: '8000.00', available: D(before.net_worth!.available).plus(8000).toFixed(2) });
    expect(after.net_worth!.total).toBe(before.net_worth!.total); // entra y se resta completo
    expect(D(after.net_position).minus(before.net_position).toFixed(2)).toBe('8000.00'); // la posición neta sigue siendo débito − deuda
    expect(await status(props.receiveDeposit(userId, contractId, { date: '2026-11-02', amount: 8000 }, NOW))).toBe(409);
    // No es ingreso.
    const nov = await stats.month(userId, '2026-11');
    expect(nov.totals.income).toBe('0.00');
  });

  it('confirmar la renta: depósito "Rentas" ligado al inmueble y al contrato; es ingreso en Estadísticas', async () => {
    const pending = await occ.pending(userId, NOW);
    expect(pending.map((o) => [o.template_id, o.due_date])).toContainEqual([templateId, '2026-11-20']);
    await occ.confirm(userId, templateId, '2026-11-20', {}, undefined, NOW);
    const rows = await prisma.debitTransaction.findMany({ where: { userId, rentalContractId: contractId, type: 'deposit' } });
    expect(rows.map((r) => [r.amount.toFixed(2), r.incomeCategory, r.propertyId])).toEqual([['8000.00', 'RENTAS', propertyId]]);
    const nov = await stats.month(userId, '2026-11');
    expect(nov.totals.income).toBe('8000.00');
    expect(nov.income_categories.map((c) => [c.category, c.amount])).toEqual([['RENTAS', '8000.00']]);
    expect(await status(occ.confirm(userId, templateId, '2026-11-20', {}, undefined, NOW))).toBe(409);
    const feed = await movements.list(userId, { kind: ['income'] });
    expect(feed.items.find((m) => m.category === 'RENTAS')!.property).toEqual({ id: propertyId, name: 'Depa Centro' });
  });

  it('gasto ligado (con su categoría) y rentabilidad: 8 000 × 12 − 12 000 = 84 000 → 5.6 % sobre 1 500 000', async () => {
    // 11 rentas cobradas antes (dic-2025 … oct-2026, como si se hubieran confirmado) + la de noviembre.
    for (let k = 0; k < 11; k++) {
      const m = new Date(Date.UTC(2025, 11 + k, 20)).toISOString().slice(0, 10);
      await debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 8000, description: 'Renta', transaction_date: m, category: 'RENTAS' } as CreateDebitTransactionDto, undefined, undefined, { propertyId, rentalContractId: contractId });
    }
    const e = await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 7000, description: 'Predial', transaction_date: '2026-03-10', category: 'HOGAR_SERVICIOS', property_id: propertyId } as CreateDebitTransactionDto);
    await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 5000, description: 'Mantenimiento', transaction_date: '2026-09-10', category: 'HOGAR_SERVICIOS', property_id: propertyId } as CreateDebitTransactionDto);
    const d = await props.detail(userId, propertyId, { from: '2025-12-01', to: '2026-11-30' }, NOW);
    expect(d.profitability).toEqual({ from: '2025-12-01', to: '2026-11-30', days: 365, rents: '96000.00', expenses: '12000.00', net: '84000.00', annual_yield: '5.60' });
    expect(d.expenses.map((x) => [x.description, x.category])).toEqual([['Mantenimiento', 'HOGAR_SERVICIOS'], ['Predial', 'HOGAR_SERVICIOS']]);
    // El gasto ligado es gasto normal con su categoría.
    const mar = await stats.month(userId, '2026-03');
    expect(mar.totals.expense).toBe('7000.00');
    expect(mar.categories.find((c) => c.category === 'HOGAR_SERVICIOS')!.amount).toBe('7000.00');
    // Editar el monto conserva el vínculo; solo un gasto se liga.
    await debitTx.update(userId, (e as { id: string }).id, { amount: 7000 });
    expect(await status(debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 1, description: 'x', transaction_date: '2026-11-01', property_id: propertyId } as CreateDebitTransactionDto))).toBe(400);
  });

  it('proyección: las rentas entran por el contrato y sus cobros pasados NO entran al promedio (sin doble conteo)', async () => {
    const p = await projection.projection(userId, 3, NOW);
    // Base ago–oct: nómina 30 000/mes (las rentas de esos meses están ligadas al contrato → fuera del promedio).
    expect(p.basis.income_avg).toBe('30000.00');
    const dec = p.months.find((m) => m.month === '2026-12')!;
    expect(dec.rents).toBe('8000.00');
    expect(dec.income).toBe('38000.00');
    expect(dec.income_by_category).toEqual([
      { key: 'NOMINA', amount: '30000.00' },
      { key: 'RENTAS', amount: '8000.00' },
    ]);
  });

  it('devolver el depósito en parte: sale lo devuelto; lo retenido es ingreso "Rentas"; el pasivo queda en 0', async () => {
    const bal = await balance();
    const s0 = await summary.getSnapshot(userId);
    const incomeBefore = (await stats.month(userId, '2026-11')).totals.income;
    expect(await status(props.returnDeposit(userId, contractId, { date: '2026-11-19', returned: 9000 }, NOW))).toBe(400);
    const r = await props.returnDeposit(userId, contractId, { date: '2026-11-19', returned: 5000 }, NOW);
    expect(r.contracts[0]!.deposit).toMatchObject({ returned: '5000.00', retained: '3000.00', held: '0.00' });
    expect(await balance()).toBe(D(bal).minus(5000).toFixed(2));
    expect((await stats.month(userId, '2026-11')).totals.income).toBe(D(incomeBefore).plus(3000).toFixed(2));
    const s1 = await summary.getSnapshot(userId);
    expect(s1.net_worth!.deposits_held).toBe('0.00');
    expect(D(s1.net_worth!.total).minus(s0.net_worth!.total).toFixed(2)).toBe('3000.00'); // −5 000 disponible, +8 000 pasivo
    const feed = await movements.list(userId, { kind: ['property'] });
    const ret = feed.items.find((m) => m.description.startsWith('Devolución de depósito'))!;
    expect(ret).toMatchObject({ flow: 'out', amount: '5000.00', signed_amount: null });
    expect(ret.legs).toHaveLength(2);
    expect(await status(props.returnDeposit(userId, contractId, { date: '2026-11-19', returned: 0 }, NOW))).toBe(409);
  });

  it('venta a 1 700 000 de una compra de 1 400 000: ganancia informativa 300 000, sin ingreso; cierra el contrato', async () => {
    const bal = await balance();
    const incomeBefore = (await stats.month(userId, '2026-11')).totals.income;
    const d = await props.sell(userId, propertyId, { date: '2026-11-20', price: 1_700_000, account_id: cashId }, NOW);
    expect(d.property).toMatchObject({ status: 'sold', sold_at: '2026-11-20', sale_price: '1700000.00', gain: '300000.00' });
    expect(d.contracts[0]).toMatchObject({ status: 'ended', ended_at: '2026-11-20' });
    expect(await balance()).toBe(D(bal).plus(1_700_000).toFixed(2));
    expect((await stats.month(userId, '2026-11')).totals.income).toBe(incomeBefore);
    const s = await summary.getSnapshot(userId);
    expect(s.liquidity!.non_financial).toBe('0.00');
    expect(s.net_worth!.properties).toBe('0.00');
    expect(await status(props.sell(userId, propertyId, { date: '2026-11-20', price: 1, account_id: cashId }, NOW))).toBe(409);
    expect(await status(props.remove(userId, propertyId))).toBe(409); // con historia
    // Ya no se liga un gasto nuevo a un inmueble vendido.
    expect(await status(debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 1, description: 'x', transaction_date: '2026-11-20', property_id: propertyId } as CreateDebitTransactionDto))).toBe(409);
    const t = await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: templateId } });
    expect(t.endDate?.toISOString().slice(0, 10)).toBe('2026-11-20');
  });

  it('sin historia se borra; con salida registrada al comprar, no; lista, paquete y Excel', async () => {
    const d = await props.create(userId, { name: 'Terreno', type: 'terreno', purchase_date: '2026-11-01', purchase_price: 100, initial_valuation: { value: 100 } }, NOW);
    await props.remove(userId, d.property.id);
    expect(await prisma.property.count({ where: { id: d.property.id } })).toBe(0);
    const bal = await balance();
    const p = await props.create(userId, { name: 'Local', type: 'local', purchase_date: '2026-11-01', purchase_price: 200_000, initial_valuation: { value: 200_000 }, outflow: { account_id: cashId, amount: 50_000 } }, NOW);
    expect(p.property).toMatchObject({ purchase_outflow: '50000.00', has_history: true });
    expect(await balance()).toBe(D(bal).minus(50_000).toFixed(2));
    expect((await stats.month(userId, '2026-11')).totals.expense).toBe('0.00'); // la compra no es gasto
    expect(await status(props.remove(userId, p.property.id))).toBe(409);
    const list = await props.list(userId);
    expect(list.items.map((i) => i.status)).toEqual(['active', 'sold']);
    expect(list.totals).toMatchObject({ active_count: 1, value: '200000.00' });
    const sync = await props.syncSection(userId, NOW);
    expect(Object.keys(sync.details).sort()).toEqual(list.items.map((i) => i.id).sort());
    const x = await exporter.exportAll(userId);
    expect(x.filename).toBe('inmuebles.xlsx');
    expect(x.buffer.length).toBeGreaterThan(1000);
  });
});
