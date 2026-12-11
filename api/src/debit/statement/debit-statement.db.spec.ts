import ExcelJS from 'exceljs';
import { AccountType, Prisma, SnapshotSource } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { PeriodsService } from '../periods/periods.service';
import { AccountsService } from '../accounts/accounts.service';
import { DebitOverviewService } from '../overview/debit-overview.service';
import { DebitExportService } from './debit-export.service';
import { addDays, civilToday } from '../../common/timezone';
import { dateStr } from '../../common/serialize';

// ─────────────────────────────────────────────────────────────────────────
// Fase 3c-3 — estado de cuenta y overview de débito contra la BD de
// DESARROLLO, con un usuario desechable `zz_stmt_*` (se borra al final):
//  - depósito que cruza el tope (principal + excedente), gasto que drena el
//    excedente (PF1), traspaso y conciliación del corte → cuadra al centavo;
//  - un depósito registrado con fecha anterior DESPUÉS de la foto inicial se
//    explica como "cambio posterior a las fotos" (sin explicar = 0);
//  - overview = GET /debit/accounts (saldos, excedente oculto en 0) y
//    can_archive = regla de DELETE.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_stmt_';
const config = { get: () => ({ currency: 'MXN', locale: 'es-MX', timezone: 'America/Mexico_City' }) } as unknown as InstanceConfigService;

async function resumen(buf: Buffer): Promise<{ map: Map<string, number | null>; wb: ExcelJS.Workbook }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const map = new Map<string, number | null>();
  wb.getWorksheet('Resumen')!.eachRow((row, n) => {
    if (n === 1) return;
    const v = row.getCell(2).value;
    map.set(String(row.getCell(1).value).trim(), v === null ? null : Number(v));
  });
  return { map, wb };
}

(RUN ? describe : describe.skip)('estado de cuenta de débito (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const overview = new DebitOverviewService(prisma);
  const exporter = new DebitExportService(prisma, config, overview);
  let userId = '';

  // monthly_reconciliation no tiene user_id: su FK NO ACTION a la cuenta se verifica antes de
  // que la cascada usuario → periodo → conciliación la borre. Se borran primero los periodos.
  const cleanup = async (where: Prisma.UserWhereInput) => {
    await prisma.monthlyPeriod.deleteMany({ where: { user: where } });
    await prisma.user.deleteMany({ where });
  };

  beforeAll(async () => {
    await prisma.$connect();
    await cleanup({ username: { startsWith: PREFIX } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    if (userId) await cleanup({ id: userId });
    await prisma.$disconnect();
  });

  it('cruce de tope, drenado del excedente, traspaso y corte: cuadra; un registro tardío se explica', async () => {
    const T = civilToday(new Date());
    const d = (n: number) => addDays(T, n);
    const acc = await accounts.create(userId, {
      name: 'Inversión estado', type: AccountType.investment,
      investment_config: { annual_rate: 10, payment_frequency: 'daily', weekdays_only: false, cap_amount: 1000 },
    });
    const dest = await accounts.create(userId, { name: 'Destino', type: AccountType.cash });
    // La cuenta "existe" desde hace 10 días (fixture) para poder fechar movimientos antes.
    await prisma.debitAccount.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - 10 * 86_400_000) } });

    await accounts.applyDeposit(userId, acc.id, new Prisma.Decimal(900), 'fondeo', d(-5));
    // Foto automática del cierre de T−4: principal 900.
    await prisma.dailySnapshot.create({ data: { userId, date: d(-4), debitTotal: 900, source: SnapshotSource.auto } });
    await prisma.dailyAccountBalance.create({
      data: { userId, accountId: acc.id, accountName: 'Inversión estado', parentAccountId: null, date: d(-4), balance: 900 },
    });

    const dep = await accounts.applyDeposit(userId, acc.id, new Prisma.Decimal(300), 'cruza el tope', d(-3));
    expect(dep.splitDeposit).toBe(true); // 100 al principal + 200 al excedente
    const exp = await accounts.applyExpense(userId, acc.id, new Prisma.Decimal(250), 'drena el excedente', d(-2));
    expect(exp.subDeleted).toBe(true); // excedente 200 → 0 (se conserva, oculto) + 50 del principal
    await accounts.transfer(userId, { from_account_id: acc.id, to_account_id: dest.id, amount: 100, transaction_date: dateStr(d(-1)) });
    // Corte: el banco dice 860 (calculado 850) → diferencia +10 sin movimiento.
    await periods.close(userId, { account_balances: [{ account_id: acc.id, reported_balance: 860 }, { account_id: dest.id, reported_balance: 100 }] });

    // Fase 3c-4: la lista de periodos resume su conciliación y el corte se exporta.
    const closedP = (await periods.list(userId, 24, 0)).items.find((p) => p.status === 'closed')!;
    expect(closedP.summary).toEqual({ accounts: 2, with_difference: 1, unclassified: 1, total_difference: '10.00' });
    const pw = new ExcelJS.Workbook();
    await pw.xlsx.load((await exporter.period(userId, closedP.id)).buffer as unknown as ArrayBuffer);
    const corte = pw.getWorksheet('Corte')!;
    expect(corte.rowCount).toBe(1 + 2 + 1);
    const rowsC = [2, 3].map((n) => [String(corte.getRow(n).getCell(1).value), Number(corte.getRow(n).getCell(4).value), String(corte.getRow(n).getCell(5).value)]);
    expect(rowsC).toContainEqual(['Inversión estado', 10, 'Sin clasificar']);
    expect(rowsC).toContainEqual(['Destino', 0, 'Sin diferencia']);

    const from = dateStr(d(-3));
    const to = dateStr(T);
    let r = await resumen((await exporter.statement(userId, acc.id, from, to)).buffer);
    expect(r.map.get(`Saldo inicial (cierre del ${dateStr(d(-4))})`)).toBe(900);
    expect(r.map.get('Total de entradas')).toBe(300);
    expect(r.map.get('Total de salidas')).toBe(350);
    expect(r.map.get('Saldo calculado (inicial + entradas − salidas)')).toBe(850);
    expect(r.map.get(`Saldo final (actual, ${to})`)).toBe(860);
    expect(r.map.get('Por conciliaciones del corte')).toBe(10);
    expect(r.map.get('Diferencia sin explicar')).toBe(0);
    const mov = r.wb.getWorksheet('Movimientos')!;
    // 5 filas reales (depósito 100 + 200 excedente, gasto 200 excedente + 50 principal, traspaso) + totales.
    expect(mov.rowCount).toBe(1 + 5 + 1);
    // Fase 7a-1: columna Categoría tras Tipo (Apartado = 5, Contraparte = 6, Saldo corrido = 9).
    const apartados = [2, 3, 4, 5, 6].map((n) => String(mov.getRow(n).getCell(5).value));
    expect(apartados.filter((a) => a === 'Excedente')).toHaveLength(2);
    expect(Number(mov.getRow(6).getCell(9).value)).toBe(850); // saldo corrido final (sin el ajuste del corte)
    expect(String(mov.getRow(6).getCell(6).value)).toBe('Destino');
    expect(r.wb.getWorksheet('Conciliaciones')!.rowCount).toBe(1 + 1 + 1);

    // Depósito de 40 con fecha T−6, registrado DESPUÉS de la foto de T−4.
    await accounts.applyDeposit(userId, acc.id, new Prisma.Decimal(40), 'registrado tarde', d(-6));
    r = await resumen((await exporter.statement(userId, acc.id, from, to)).buffer);
    expect(r.map.get('Ese día según el historial actual')).toBe(940);
    expect(r.map.get('Por cambios posteriores a las fotos')).toBe(40);
    expect(r.map.get('Diferencia sin explicar')).toBe(0);

    // Periodo cerrado en el pasado sin foto final: se usa el historial (cuadra).
    r = await resumen((await exporter.statement(userId, acc.id, dateStr(d(-5)), dateStr(d(-2)))).buffer);
    expect(r.map.get('Diferencia sin explicar')).toBe(0);

    // Overview = GET /debit/accounts; excedente en 0 oculto; can_archive = regla de DELETE.
    const o = await overview.overview(userId, false);
    const list = await accounts.findAll(userId);
    for (const a of list) {
      const i = o.items.find((x) => x.id === a.id)!;
      expect(i.total_balance).toBe(a.total_balance);
      expect(i.principal_balance).toBe(a.current_balance);
      expect(i.excedente?.balance ?? null).toBe(a.sub_account?.current_balance ?? null);
    }
    const inv = o.items.find((x) => x.id === acc.id)!;
    expect(inv.excedente).toBeNull();
    expect(inv.investment_config?.cap_amount).toBe('1000.00');
    expect(inv.can_archive).toBe(false);
    expect(o.totals.total_balance).toBe('1000.00'); // 900 + 100

    // Excel de la lista: mismas cifras y fila de totales.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await exporter.accounts(userId, false)).buffer as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Cuentas')!;
    expect(ws.rowCount).toBe(1 + 2 + 1);
    const total = ws.getRow(4).getCell(6).value as { result: number };
    expect(Number(total.result)).toBe(1000);
  });

  it('validaciones del periodo: from > to y fechas inexistentes → 400', async () => {
    const acc = (await accounts.findAll(userId))[0]!;
    await expect(exporter.statement(userId, acc.id, '2026-11-10', '2026-11-01')).rejects.toThrow('anterior o igual');
    await expect(exporter.statement(userId, acc.id, '2026-02-30', '2026-03-01')).rejects.toThrow('no es una fecha válida');
  });
});
