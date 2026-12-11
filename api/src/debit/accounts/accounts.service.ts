import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { RECURRING_SOURCE_ARCHIVED, type RecurringSourceArchived } from '../../recurring/recurring.events';
import {
  AccountType,
  DebitAccount,
  DebitTxType,
  InvestmentConfig,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { civilToday, parseCivilDateOnly } from '../../common/timezone';
import { money, serializeAccount } from '../debit.serializers';
import type { TransferResponse } from '@finanzapp/contracts';
import { PeriodsService } from '../periods/periods.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { TransferDto } from './dto/transfer.dto';
import type { IdempotencyScope } from '../../common/idempotency/idempotency.service';
import { accountArchived, insufficientFunds, notFound, validationError } from '../../common/rejection';
import { ConfigureInvestmentDto } from './dto/configure-investment.dto';
import { NO_CATEGORY, type DebitCategoryData } from '../../common/debit-category';
import { INFLOW_TYPES } from '../statement/statement';

const ZERO = new Prisma.Decimal(0);

type Tx = Prisma.TransactionClient;
/** Fase 10a-1: liga las filas a una inversión a plazo y, si se da, fuerza su operation_id.
 *  Fase 10a-2: también a un inmueble y a un contrato de renta. */
export interface TermLink {
  termInvestmentId?: string;
  operationId?: string;
  propertyId?: string | null;
  rentalContractId?: string | null;
  brokerId?: string | null; // Fase 10b
  jobId?: string | null; // Fase 11-1: trabajo (cobro o costo ligado)
  jobPaymentId?: string | null; // Fase 11-1: registro del cobro (solo su depósito)
  jobRefundId?: string | null; // Fase 12-1: registro de la devolución (solo su retiro)
}
type AccountWithConfig = DebitAccount & { investmentConfig: InvestmentConfig | null };

export interface DepositResult {
  transaction: Prisma.DebitTransactionGetPayload<object>;
  subAccountCreated: boolean;
  subAccountId?: string;
  splitDeposit?: boolean;
}
export interface ExpenseResult {
  transaction: Prisma.DebitTransactionGetPayload<object>;
  // Fix H1: el sub-apartado quedó VACÍO (en 0). Ya no se borra.
  subDeleted: boolean;
}

// Fix H1: una parte de una operación (cuánto se movió realmente en cada cuenta).
interface Leg {
  accountId: string;
  amount: Prisma.Decimal;
}

// Fix H1: vista "unida" de una operación para las respuestas que el móvil ya
// conoce (un solo movimiento con el monto total, id de la fila principal).
function mergedView(
  rows: Prisma.DebitTransactionGetPayload<object>[],
  principalId: string,
): Prisma.DebitTransactionGetPayload<object> {
  const main = rows.find((r) => r.accountId === principalId) ?? rows[0]!;
  const total = rows.reduce((acc, r) => acc.plus(r.amount), ZERO);
  return { ...main, amount: total };
}

export const ARCHIVED_MESSAGE = 'La cuenta está archivada; restáurala para operar con ella';

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly periods: PeriodsService,
    // Fase 8a-1: avisa el archivado (las plantillas recurrentes se pausan). Opcional
    // para las pruebas que construyen el servicio a mano.
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // ════════════════ HELPERS PRIVADOS (operan sobre tx) ════════════════

  // H-1 (Fase 13-2): bloquea la fila de la cuenta PRINCIPAL antes de leer su
  // saldo. Un sub-apartado solo se crea/lee/muta mientras el llamador ya tiene
  // este candado sobre su principal (ninguna ruta pública permite operar
  // directamente sobre un sub: `isSubAccount: false` en cada `findFirst` de
  // arriba) — bloquear solo el principal basta para serializar el par
  // completo. No valida existencia/pertenencia (eso lo hace el `findFirst`
  // de cada llamador justo después): aquí solo se asegura el orden lectura↔bloqueo.
  private async lockAccount(tx: Tx, accountId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM debit_accounts WHERE id = ${accountId} FOR UPDATE`;
  }

  // HELPER A — Fix H1: el sub-apartado NO se borra al vaciarse; se REUTILIZA
  // (con su investment_config) al volver a cruzar el tope. wasJustCreated es
  // true también al REACTIVARLO desde 0: para el usuario el excedente "aparece"
  // (mismo aviso/notificación que una creación — decisión 4 de Fix H1).
  private async getOrCreateSubAccount(
    tx: Tx,
    parent: DebitAccount,
    userId: string,
  ): Promise<{ subAccount: DebitAccount; wasJustCreated: boolean }> {
    const existing = await tx.debitAccount.findFirst({
      where: { parentId: parent.id, isSubAccount: true },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) {
      return { subAccount: existing, wasJustCreated: existing.currentBalance.isZero() };
    }
    const subAccount = await tx.debitAccount.create({
      data: {
        userId,
        name: `${parent.name} — Excedente`,
        type: parent.type,
        isSubAccount: true,
        parentId: parent.id,
        currentBalance: 0,
      },
    });
    return { subAccount, wasJustCreated: true };
  }

  // HELPER B — decide cómo se reparte un depósito (no muta saldos). Devuelve
  // uno o dos "splits" {accountId, amount}: normalmente todo va a una cuenta,
  // pero si el depósito cruza el tope, el espacio hasta el tope va al principal
  // y el excedente al sub-apartado (creándolo si hace falta).
  private async routeDeposit(
    tx: Tx,
    account: AccountWithConfig,
    amount: Prisma.Decimal,
    userId: string,
  ): Promise<{
    splits: { accountId: string; amount: Prisma.Decimal }[];
    subAccountCreated: boolean;
    subAccountId?: string;
  }> {
    const cap = account.investmentConfig?.capAmount ?? null;

    // Caso 1: sin tope (o cuenta efectivo) → todo al principal.
    if (account.type === AccountType.cash || cap === null) {
      return {
        splits: [{ accountId: account.id, amount }],
        subAccountCreated: false,
      };
    }

    // Caso 2: el principal ya está en el tope (o por encima) → todo al sub.
    if (account.currentBalance.greaterThanOrEqualTo(cap)) {
      const { subAccount, wasJustCreated } = await this.getOrCreateSubAccount(
        tx,
        account,
        userId,
      );
      return {
        splits: [{ accountId: subAccount.id, amount }],
        subAccountCreated: wasJustCreated,
        subAccountId: subAccount.id,
      };
    }

    // Caso 3: el principal tiene espacio bajo el tope.
    const espacio = cap.minus(account.currentBalance);
    if (amount.lessThanOrEqualTo(espacio)) {
      // Cabe completo sin superar el tope → todo al principal.
      return {
        splits: [{ accountId: account.id, amount }],
        subAccountCreated: false,
      };
    }

    // El depósito supera el espacio: llena el principal hasta el tope y manda
    // el excedente al sub (creándolo si hace falta).
    const excedente = amount.minus(espacio);
    const { subAccount, wasJustCreated } = await this.getOrCreateSubAccount(
      tx,
      account,
      userId,
    );
    return {
      splits: [
        { accountId: account.id, amount: espacio },
        { accountId: subAccount.id, amount: excedente },
      ],
      subAccountCreated: wasJustCreated,
      subAccountId: subAccount.id,
    };
  }

  // HELPER C — retiro con sub-apartado (PF1). Muta saldos y devuelve las PARTES
  // reales (Fix H1): el sub se drena primero y, si no alcanza, el remanente sale
  // del principal. El sub vaciado queda en 0 (NO se borra). Principal primero.
  private async routeWithdrawal(
    tx: Tx,
    account: DebitAccount,
    amount: Prisma.Decimal,
  ): Promise<{ legs: Leg[]; subEmptied: boolean }> {
    const sub = await tx.debitAccount.findFirst({
      where: { parentId: account.id, isSubAccount: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!sub || sub.currentBalance.isZero()) {
      if (account.currentBalance.lessThan(amount)) {
        throw insufficientFunds('Saldo insuficiente');
      }
      await tx.debitAccount.update({
        where: { id: account.id },
        data: { currentBalance: { decrement: amount } },
      });
      return { legs: [{ accountId: account.id, amount }], subEmptied: false };
    }

    if (sub.currentBalance.greaterThanOrEqualTo(amount)) {
      await tx.debitAccount.update({
        where: { id: sub.id },
        data: { currentBalance: { decrement: amount } },
      });
      return {
        legs: [{ accountId: sub.id, amount }],
        subEmptied: sub.currentBalance.equals(amount),
      };
    }

    // El sub no alcanza: se vacía (queda en 0) y el remanente sale del principal.
    const remainder = amount.minus(sub.currentBalance);
    if (account.currentBalance.lessThan(remainder)) {
      throw insufficientFunds('Saldo insuficiente (principal + sub-apartado)');
    }
    await tx.debitAccount.update({
      where: { id: sub.id },
      data: { currentBalance: { decrement: sub.currentBalance } },
    });
    await tx.debitAccount.update({
      where: { id: account.id },
      data: { currentBalance: { decrement: remainder } },
    });
    return {
      legs: [
        { accountId: account.id, amount: remainder },
        { accountId: sub.id, amount: sub.currentBalance },
      ],
      subEmptied: true,
    };
  }

  // ════════════════ DEPÓSITO / RETIRO (núcleo sobre tx) ════════════════

  private async depositCore(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    keepOperationId?: string,
    cat: DebitCategoryData = NO_CATEGORY, // Fase 7a-1: en todas las filas
    occurrenceId: string | null = null, // Fase 8a-1: ocurrencia recurrente (todas las filas)
    type: DebitTxType = DebitTxType.deposit, // Fase 9-1: también desembolso de préstamo
    term: TermLink = {}, // Fase 10a-1: inversión a plazo + operation_id forzado
  ): Promise<DepositResult> {
    // H-1: bloquea la cuenta ANTES de leer su saldo/tope (dos depósitos/retiros
    // concurrentes no pueden decidir ambos sobre el mismo saldo obsoleto). Los
    // sub-apartados solo se crean/mutan con este candado ya tomado (ver
    // `routeDeposit`/`routeWithdrawal`), así que bloquear el principal basta.
    await this.lockAccount(tx, accountId);
    const account = await tx.debitAccount.findFirst({
      where: { id: accountId, userId, isSubAccount: false },
      include: { investmentConfig: true },
    });
    if (!account) {
      throw notFound('Cuenta no encontrada');
    }
    if (account.archivedAt) throw accountArchived(ARCHIVED_MESSAGE);

    const route = await this.routeDeposit(tx, account, amount, userId);
    // Fix H1: depósito dividido por tope (Fix K2) → mismo operation_id.
    const operationId =
      term.operationId ?? (route.splits.length > 1 ? (keepOperationId ?? randomUUID()) : null);
    // Uno o dos movimientos: cada split incrementa su saldo y registra su
    // propia transacción DEPOSIT (ambas dentro de la misma tx atómica).
    const created: Prisma.DebitTransactionGetPayload<object>[] = [];
    for (const split of route.splits) {
      await tx.debitAccount.update({
        where: { id: split.accountId },
        data: { currentBalance: { increment: split.amount } },
      });
      created.push(
        await tx.debitTransaction.create({
          data: {
            accountId: split.accountId,
            userId,
            type,
            amount: split.amount,
            description,
            transactionDate: date,
            operationId,
            incomeCategory: type === DebitTxType.deposit ? cat.incomeCategory : null,
            recurringOccurrenceId: occurrenceId,
            termInvestmentId: term.termInvestmentId ?? null,
            propertyId: term.propertyId ?? null,
            rentalContractId: term.rentalContractId ?? null,
            brokerId: term.brokerId ?? null,
            jobId: term.jobId ?? null,
            jobPaymentId: term.jobPaymentId ?? null,
          },
        }),
      );
    }
    return {
      // Vista unida (monto total, fila del principal), como antes de Fix H1.
      transaction: mergedView(created, account.id),
      subAccountCreated: route.subAccountCreated,
      subAccountId: route.subAccountId,
      splitDeposit: route.splits.length > 1,
    };
  }

  // Núcleo de retiro: PF1 (drena el sub primero) y registra UNA fila por cuenta
  // afectada con su monto real, todas con el mismo operation_id (Fix H1).
  // Reutilizado por gasto y pago de crédito.
  private async withdrawCore(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    type: DebitTxType,
    keepOperationId?: string,
    creditCardId?: string,
    cat: DebitCategoryData = NO_CATEGORY, // Fase 7a-1: solo gastos; en todas las filas
    occurrenceId: string | null = null, // Fase 8a-1
    term: TermLink = {}, // Fase 10a-1
  ): Promise<{
    transaction: Prisma.DebitTransactionGetPayload<object>;
    newBalance: Prisma.Decimal;
    subDeleted: boolean;
  }> {
    // H-1: mismo candado que en el depósito — bloquea el principal antes de
    // leer el saldo que se va a validar (ver nota en `depositCore`).
    await this.lockAccount(tx, accountId);
    const account = await tx.debitAccount.findFirst({
      where: { id: accountId, userId, isSubAccount: false },
    });
    if (!account) {
      throw notFound('Cuenta no encontrada');
    }
    if (account.archivedAt) throw accountArchived(ARCHIVED_MESSAGE);

    // Lanza INSUFFICIENT_FUNDS (400) si el saldo (principal + sub) es insuficiente,
    // antes de registrar nada.
    const { legs, subEmptied } = await this.routeWithdrawal(tx, account, amount);
    const operationId = term.operationId ?? (legs.length > 1 ? (keepOperationId ?? randomUUID()) : null);
    const rows: Prisma.DebitTransactionGetPayload<object>[] = [];
    for (const leg of legs) {
      rows.push(
        await tx.debitTransaction.create({
          data: {
            accountId: leg.accountId,
            userId,
            type,
            amount: leg.amount,
            description,
            transactionDate: date,
            transferCounterpartId: null,
            operationId,
            creditCardId: creditCardId ?? null,
            category: type === DebitTxType.expense ? cat.category : null,
            recurringOccurrenceId: occurrenceId,
            termInvestmentId: term.termInvestmentId ?? null,
            propertyId: term.propertyId ?? null,
            rentalContractId: term.rentalContractId ?? null,
            brokerId: term.brokerId ?? null,
            jobId: term.jobId ?? null,
            jobPaymentId: term.jobPaymentId ?? null,
            jobRefundId: term.jobRefundId ?? null,
          },
        }),
      );
    }
    const after = await tx.debitAccount.findUniqueOrThrow({
      where: { id: account.id },
    });
    return {
      transaction: mergedView(rows, account.id),
      newBalance: after.currentBalance,
      subDeleted: subEmptied,
    };
  }

  private async expenseCore(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    cat: DebitCategoryData = NO_CATEGORY,
    occurrenceId: string | null = null,
    link: TermLink = {}, // Fase 10a-2: inmueble del gasto ligado
  ): Promise<ExpenseResult> {
    const { transaction, subDeleted } = await this.withdrawCore(
      tx,
      userId,
      accountId,
      amount,
      description,
      date,
      DebitTxType.expense,
      undefined,
      undefined,
      cat,
      occurrenceId,
      link,
    );
    return { transaction, subDeleted };
  }

  // Retiro público reutilizable (gasto o pago de crédito). Si recibe un
  // prismaClient, opera sobre esa transacción (atómico con el llamador).
  async applyWithdrawal(
    accountId: string,
    amount: Prisma.Decimal,
    userId: string,
    description: string,
    transactionDate: string,
    type: DebitTxType,
    prismaClient?: Tx,
    creditCardId?: string, // Fase 3c-2: pago de tarjeta → la tarjeta pagada
    operationId?: string, // Fase 12-1: el pago lleva SIEMPRE operation_id (su reparto lo usa la anulación)
  ): Promise<{ newBalance: Prisma.Decimal; subAccountDeleted: boolean }> {
    const date = parseCivilDateOnly(transactionDate);
    const run = (tx: Tx) =>
      this.withdrawCore(tx, userId, accountId, amount, description, date, type, undefined, creditCardId, NO_CATEGORY, null, { operationId });
    const res = prismaClient
      ? await run(prismaClient)
      : await this.prisma.$transaction(run);
    return { newBalance: res.newBalance, subAccountDeleted: res.subDeleted };
  }

  // Públicos sobre la transacción del llamador (Fase 6-1: TransactionsService
  // abre la tx para registrar en ella la Idempotency-Key).
  applyDepositInTx(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    cat: DebitCategoryData = NO_CATEGORY,
    occurrenceId: string | null = null,
    link: TermLink = {}, // Fase 10a-2: renta (inmueble + contrato)
  ): Promise<DepositResult> {
    return this.depositCore(tx, userId, accountId, amount, description, date, undefined, cat, occurrenceId, DebitTxType.deposit, link);
  }

  applyExpenseInTx(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    cat: DebitCategoryData = NO_CATEGORY,
    occurrenceId: string | null = null,
    link: TermLink = {}, // Fase 10a-2: gasto ligado a un inmueble
  ): Promise<ExpenseResult> {
    return this.expenseCore(tx, userId, accountId, amount, description, date, cat, occurrenceId, link);
  }

  // Fase 9-1 — movimiento de PRÉSTAMO sobre la tx del llamador: desembolso
  // (entra con la ruta del depósito: tope y sub-apartado) o pago / abono (sale con
  // PF1). No son ingreso ni gasto: sin categoría. Devuelve la fila principal y el
  // operation_id (si la operación tiene varias partes).
  async applyLoanMovementInTx(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    direction: 'in' | 'out',
    occurrenceId: string | null = null,
    // Fase 9-2: préstamos OTORGADOS → { in: loan_collection, out: loan_given }.
    types: { in: DebitTxType; out: DebitTxType } = { in: DebitTxType.loan_disbursement, out: DebitTxType.loan_payment },
  ): Promise<{ transactionId: string; operationId: string | null }> {
    if (direction === 'in') {
      const r = await this.depositCore(tx, userId, accountId, amount, description, date, undefined, NO_CATEGORY, occurrenceId, types.in);
      return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
    }
    const r = await this.withdrawCore(tx, userId, accountId, amount, description, date, types.out, undefined, undefined, NO_CATEGORY, occurrenceId);
    return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
  }

  // Fase 10a-1: movimiento de una inversión a plazo. Salida `term_open` por PF1;
  // entradas (`term_close`, `interest`) por la ruta del depósito (tope y
  // sub-apartado). Todas las filas llevan term_investment_id; `operationId`
  // (si se da) agrupa las filas de varios pasos en UNA operación.
  async applyTermMovementInTx(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    type: 'term_open' | 'term_close' | 'interest',
    termInvestmentId: string,
    operationId: string | null = null,
  ): Promise<{ transactionId: string; operationId: string | null }> {
    const term: TermLink = { termInvestmentId, ...(operationId ? { operationId } : {}) };
    if (type === 'term_open') {
      const r = await this.withdrawCore(tx, userId, accountId, amount, description, date, DebitTxType.term_open, undefined, undefined, NO_CATEGORY, null, term);
      return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
    }
    const r = await this.depositCore(tx, userId, accountId, amount, description, date, undefined, NO_CATEGORY, null, DebitTxType[type], term);
    return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
  }

  // Fase 10a-2: movimiento de un INMUEBLE (no es ingreso ni gasto): salidas
  // (`property_purchase`, `security_deposit_out`) por PF1; entradas (`property_sale`,
  // `security_deposit_in`) por la ruta del depósito; y la parte retenida de un
  // depósito en garantía como `deposit` "Rentas" (ingreso). `link` lleva inmueble,
  // contrato y, si se da, el operation_id común.
  async applyPropertyMovementInTx(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    type: 'property_purchase' | 'property_sale' | 'security_deposit_in' | 'security_deposit_out' | 'rent_retained',
    link: TermLink,
  ): Promise<{ transactionId: string; operationId: string | null }> {
    if (type === 'property_purchase' || type === 'security_deposit_out') {
      const r = await this.withdrawCore(tx, userId, accountId, amount, description, date, DebitTxType[type], undefined, undefined, NO_CATEGORY, null, link);
      return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
    }
    const r =
      type === 'rent_retained'
        ? await this.depositCore(tx, userId, accountId, amount, description, date, undefined, { category: null, incomeCategory: 'RENTAS' }, null, DebitTxType.deposit, link)
        : await this.depositCore(tx, userId, accountId, amount, description, date, undefined, NO_CATEGORY, null, DebitTxType[type], link);
    return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
  }

  // Fase 10b: movimiento de una CASA DE BOLSA. Depósito `broker_deposit` (PF1; traspaso,
  // no es gasto); retiro: parte de capital `broker_withdrawal` y parte "rendimiento"
  // `interest` (ingreso "Rendimientos"), ambas por la ruta del depósito. `link` lleva la
  // casa de bolsa y el operation_id común (siempre dado: la operación se borra junta).
  async applyBrokerMovementInTx(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    type: 'broker_deposit' | 'broker_withdrawal' | 'interest',
    link: TermLink & { brokerId: string; operationId: string },
  ): Promise<{ transactionId: string; operationId: string | null }> {
    if (type === 'broker_deposit') {
      const r = await this.withdrawCore(tx, userId, accountId, amount, description, date, DebitTxType.broker_deposit, undefined, undefined, NO_CATEGORY, null, link);
      return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
    }
    const r = await this.depositCore(tx, userId, accountId, amount, description, date, undefined, NO_CATEGORY, null, DebitTxType[type], link);
    return { transactionId: r.transaction.id, operationId: r.transaction.operationId };
  }

  // Fase 12-1 — devolución de un trabajo o venta: sale con PF1 (no es gasto: resta del ingreso).
  async applyJobRefundInTx(
    tx: Tx,
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    link: { jobId: string; jobRefundId: string; operationId: string },
  ): Promise<void> {
    await this.withdrawCore(tx, userId, accountId, amount, description, date, DebitTxType.job_refund, undefined, undefined, NO_CATEGORY, null, link);
  }

  // Fase 12-1 — anulación de un traspaso: el monto vuelve a SALIR del destino con PF1 (sub primero).
  // Solo mueve saldos y devuelve las partes; el llamador registra las filas (con reversal_of).
  async withdrawLegsInTx(tx: Tx, userId: string, principalId: string, amount: Prisma.Decimal): Promise<{ accountId: string; amount: Prisma.Decimal }[]> {
    await this.lockAccount(tx, principalId); // H-1: ver nota en withdrawCore/depositCore.
    const account = await tx.debitAccount.findFirst({ where: { id: principalId, userId, isSubAccount: false } });
    if (!account) throw notFound('Cuenta no encontrada');
    if (account.archivedAt) throw accountArchived(ARCHIVED_MESSAGE);
    return (await this.routeWithdrawal(tx, account, amount)).legs;
  }

  // Públicos (abren la transacción atómica).
  applyDeposit(
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
  ): Promise<DepositResult> {
    return this.prisma.$transaction((tx) => this.applyDepositInTx(tx, userId, accountId, amount, description, date));
  }

  applyExpense(
    userId: string,
    accountId: string,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
  ): Promise<ExpenseResult> {
    return this.prisma.$transaction((tx) => this.applyExpenseInTx(tx, userId, accountId, amount, description, date));
  }

  // ════════════════ OPERACIONES (Fix H1) ════════════════

  // Revierte las filas de UNA operación (cada parte en su cuenta, con su monto
  // real) y las elimina. 409 si alguna cuenta quedaría en negativo (el dinero
  // ya se movió después). Solo para movimientos editables del usuario.
  async revertOperationRows(tx: Tx, rows: Prisma.DebitTransactionGetPayload<object>[]): Promise<void> {
    for (const r of rows) {
      const inflow = INFLOW_TYPES.includes(r.type); // Fase 10a-1: todas las entradas (también term_close)
      const acc = await tx.debitAccount.update({
        where: { id: r.accountId },
        data: { currentBalance: { increment: inflow ? r.amount.negated() : r.amount } },
      });
      if (acc.currentBalance.lessThan(0)) {
        throw new ConflictException(
          'No se puede modificar este movimiento: el dinero ya se movió después y una cuenta quedaría en negativo',
        );
      }
    }
    await tx.debitTransaction.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  }

  // Vuelve a aplicar un depósito/gasto con el enrutamiento normal (PF1 / tope),
  // conservando el operation_id si vuelve a dividirse. Devuelve la vista unida.
  async reapplyOperation(
    tx: Tx,
    userId: string,
    principalId: string,
    type: DebitTxType,
    amount: Prisma.Decimal,
    description: string,
    date: Date,
    keepOperationId: string,
    cat: DebitCategoryData = NO_CATEGORY, // Fase 7a-1: se conserva al re-enrutar
    occurrenceId: string | null = null, // Fase 8a-1: también el vínculo recurrente
  ): Promise<Prisma.DebitTransactionGetPayload<object>> {
    if (type === DebitTxType.deposit) {
      const r = await this.depositCore(tx, userId, principalId, amount, description, date, keepOperationId, cat, occurrenceId);
      return r.transaction;
    }
    const r = await this.withdrawCore(tx, userId, principalId, amount, description, date, type, keepOperationId, undefined, cat, occurrenceId);
    return r.transaction;
  }

  // ════════════════════════════ CRUD ════════════════════════════

  async create(userId: string, dto: CreateAccountDto) {
    // ¿Es la primera cuenta principal del usuario? (para auto-crear periodo)
    const isFirst =
      (await this.prisma.debitAccount.count({
        where: { userId, isSubAccount: false },
      })) === 0;

    const id = await this.prisma.$transaction(async (tx) => {
      const account = await tx.debitAccount.create({
        data: {
          userId,
          name: dto.name,
          type: dto.type,
          currentBalance: 0,
          isSubAccount: false,
          parentId: null,
        },
      });

      if (dto.type === AccountType.investment) {
        const cfg = dto.investment_config!;
        await tx.investmentConfig.create({
          data: {
            accountId: account.id,
            annualRate: new Prisma.Decimal(cfg.annual_rate),
            paymentFrequency: cfg.payment_frequency,
            weekdaysOnly: cfg.weekdays_only,
            capAmount:
              cfg.cap_amount != null ? new Prisma.Decimal(cfg.cap_amount) : null,
          },
        });
      }

      if (dto.initial_balance && dto.initial_balance > 0) {
        await this.depositCore(
          tx,
          userId,
          account.id,
          new Prisma.Decimal(dto.initial_balance),
          'Saldo inicial',
          civilToday(new Date()),
        );
      }

      return account.id;
    });

    // Al crear la primera cuenta de débito, asegurar el primer periodo abierto.
    if (isFirst) {
      await this.periods.ensureOpenPeriodExists(userId);
    }

    return this.findOne(userId, id);
  }

  // ════════════════════════ TRANSFERENCIA ════════════════════════
  // Fase 6-1: `idem` (opcional) registra la Idempotency-Key en la misma tx.
  // Fase 8a-1: `recurringOccurrenceId` vincula ambas filas del traspaso a su ocurrencia.
  async transfer(userId: string, dto: TransferDto, idem?: IdempotencyScope, recurringOccurrenceId?: string): Promise<TransferResponse> {
    if (dto.from_account_id === dto.to_account_id) {
      throw validationError('La cuenta origen y destino deben ser distintas');
    }
    const amount = new Prisma.Decimal(dto.amount);
    let date: Date;
    try {
      date = parseCivilDateOnly(dto.transaction_date);
    } catch (e) {
      // Antes salía como 500 (p. ej. 2026-02-31 pasa el formato del DTO).
      throw validationError((e as Error).message);
    }

    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      // H-1: bloquea AMBAS cuentas en un orden determinista (id ascendente),
      // sin importar cuál es origen y cuál destino — así dos traspasos
      // cruzados (A→B y B→A) a la vez no pueden bloquearse en orden inverso
      // entre sí (deadlock). Una sola consulta con ORDER BY id fija el orden
      // de los candados para cualquier llamador.
      const [lockA, lockB] = [dto.from_account_id, dto.to_account_id].sort();
      await tx.$queryRaw`SELECT id FROM debit_accounts WHERE id IN (${lockA}, ${lockB}) ORDER BY id FOR UPDATE`;
      const from = await tx.debitAccount.findFirst({
        where: { id: dto.from_account_id, userId, isSubAccount: false },
        include: { investmentConfig: true },
      });
      if (!from) {
        throw notFound('Cuenta origen no encontrada');
      }
      const to = await tx.debitAccount.findFirst({
        where: { id: dto.to_account_id, userId, isSubAccount: false },
        include: { investmentConfig: true },
      });
      if (!to) {
        throw notFound('Cuenta destino no encontrada');
      }
      if (from.archivedAt || to.archivedAt) throw accountArchived(ARCHIVED_MESSAGE);

      // 1) Retiro del origen (drena sub si aplica; 400 si insuficiente).
      const out = await this.routeWithdrawal(tx, from, amount);

      // 2) Depósito al destino (puede dividir principal/sub si cruza el tope).
      const route = await this.routeDeposit(tx, to, amount, userId);
      for (const split of route.splits) {
        await tx.debitAccount.update({
          where: { id: split.accountId },
          data: { currentBalance: { increment: split.amount } },
        });
      }

      // 3) Registro (Fix H1): un transfer_out por cada parte REAL del origen
      // (sub y/o principal) y un transfer_in por cada split del destino, todos
      // con el mismo operation_id → el feed los muestra como UNA operación.
      const operationId = randomUUID();
      for (const leg of out.legs) {
        await tx.debitTransaction.create({
          data: {
            accountId: leg.accountId,
            userId,
            type: DebitTxType.transfer_out,
            amount: leg.amount,
            description: `Transferencia a ${to.name}`,
            transactionDate: date,
            transferCounterpartId: to.id,
            operationId,
            recurringOccurrenceId: recurringOccurrenceId ?? null,
          },
        });
      }
      for (const split of route.splits) {
        await tx.debitTransaction.create({
          data: {
            accountId: split.accountId,
            userId,
            type: DebitTxType.transfer_in,
            amount: split.amount,
            description: `Transferencia desde ${from.name}`,
            transactionDate: date,
            transferCounterpartId: from.id,
            operationId,
            recurringOccurrenceId: recurringOccurrenceId ?? null,
          },
        });
      }

      const fromAfter = await tx.debitAccount.findUniqueOrThrow({
        where: { id: from.id },
      });
      const toAfter = await tx.debitAccount.findUniqueOrThrow({
        where: { id: to.id },
      });
      const body: TransferResponse = {
        from_account: {
          id: from.id,
          name: from.name,
          new_balance: money(fromAfter.currentBalance),
        },
        to_account: {
          id: to.id,
          name: to.name,
          new_balance: money(toAfter.currentBalance),
        },
        sub_account_created: route.subAccountCreated,
      };
      await idem?.commit(tx, body);
      return body;
    });
  }

  // Fix H1: excluye archivadas salvo includeArchived (?include_archived=true).
  async findAll(userId: string, includeArchived = false) {
    const accounts = await this.prisma.debitAccount.findMany({
      where: { userId, isSubAccount: false, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { createdAt: 'asc' },
      include: {
        investmentConfig: true,
        children: { include: { investmentConfig: true } },
      },
    });
    return accounts.map(serializeAccount);
  }

  async findOne(userId: string, id: string) {
    const account = await this.prisma.debitAccount.findFirst({
      where: { id, userId },
      include: {
        investmentConfig: true,
        children: { include: { investmentConfig: true } },
      },
    });
    if (!account) {
      throw new NotFoundException('Cuenta no encontrada');
    }
    return serializeAccount(account);
  }

  async update(userId: string, id: string, dto: UpdateAccountDto) {
    const account = await this.prisma.debitAccount.findFirst({
      where: { id, userId },
      include: { investmentConfig: true },
    });
    if (!account) {
      throw new NotFoundException('Cuenta no encontrada');
    }
    if (account.archivedAt) throw accountArchived(ARCHIVED_MESSAGE);

    await this.prisma.$transaction(async (tx) => {
      if (dto.name !== undefined) {
        await tx.debitAccount.update({ where: { id }, data: { name: dto.name } });
      }
      if (dto.investment_config) {
        if (account.type !== AccountType.investment || !account.investmentConfig) {
          throw new BadRequestException('La cuenta no es de inversión');
        }
        const c = dto.investment_config;
        const data: Prisma.InvestmentConfigUpdateInput = {};
        if (c.annual_rate !== undefined) {
          data.annualRate = new Prisma.Decimal(c.annual_rate);
        }
        if (c.payment_frequency !== undefined) {
          data.paymentFrequency = c.payment_frequency;
        }
        if (c.weekdays_only !== undefined) {
          data.weekdaysOnly = c.weekdays_only;
        }
        // cap_amount: número fija, null elimina el tope. Solo afecta el
        // enrutamiento futuro; no mueve saldos existentes (el sub persiste
        // y se drena con los retiros).
        if (c.cap_amount !== undefined) {
          data.capAmount =
            c.cap_amount === null ? null : new Prisma.Decimal(c.cap_amount);
        }
        await tx.investmentConfig.update({ where: { accountId: id }, data });
      }
    });

    return this.findOne(userId, id);
  }

  async remove(userId: string, id: string) {
    const account = await this.prisma.debitAccount.findFirst({
      where: { id, userId },
      include: { children: true },
    });
    if (!account) {
      throw new NotFoundException('Cuenta no encontrada');
    }
    if (account.isSubAccount) {
      throw new BadRequestException(
        'No se puede eliminar un sub-apartado directamente',
      );
    }

    const sub = account.children.find((c) => c.isSubAccount) ?? null;
    if (!account.currentBalance.isZero()) {
      throw new ConflictException(
        'La cuenta tiene saldo distinto de 0; no se puede eliminar',
      );
    }
    if (sub && !sub.currentBalance.isZero()) {
      throw new ConflictException(
        'El sub-apartado tiene saldo distinto de 0; no se puede eliminar',
      );
    }

    // Fix H1: NO se borra (su historial se conserva): se ARCHIVA la cuenta y su
    // sub-apartado. Misma validación y misma forma de respuesta que antes.
    if (account.archivedAt) {
      return { message: 'Cuenta eliminada correctamente' };
    }
    const now = new Date();
    await this.prisma.debitAccount.updateMany({
      where: { userId, OR: [{ id }, { parentId: id, isSubAccount: true }] },
      data: { archivedAt: now },
    });
    const evt: RecurringSourceArchived = { userId, accountId: id, name: account.name };
    await this.events?.emitAsync(RECURRING_SOURCE_ARCHIVED, evt);
    return { message: 'Cuenta eliminada correctamente' };
  }

  // Fix H1: restaura una cuenta archivada (y su sub-apartado).
  async unarchive(userId: string, id: string) {
    const account = await this.prisma.debitAccount.findFirst({
      where: { id, userId, isSubAccount: false },
    });
    if (!account) {
      throw new NotFoundException('Cuenta no encontrada');
    }
    await this.prisma.debitAccount.updateMany({
      where: { userId, OR: [{ id }, { parentId: id, isSubAccount: true }] },
      data: { archivedAt: null },
    });
    return this.findOne(userId, id);
  }

  // Configura/crea la inversión de un apartado (principal o sub). No toca cap.
  async upsertInvestmentConfig(
    userId: string,
    id: string,
    dto: ConfigureInvestmentDto,
  ) {
    const account = await this.prisma.debitAccount.findFirst({
      where: { id, userId },
      include: { investmentConfig: true },
    });
    if (!account) {
      throw new NotFoundException('Cuenta no encontrada');
    }
    if (account.archivedAt) throw accountArchived(ARCHIVED_MESSAGE);
    if (account.type !== AccountType.investment) {
      throw new BadRequestException('La cuenta no es de inversión');
    }

    if (account.investmentConfig) {
      const data: Prisma.InvestmentConfigUpdateInput = {};
      if (dto.annual_rate !== undefined) {
        data.annualRate = new Prisma.Decimal(dto.annual_rate);
      }
      if (dto.payment_frequency !== undefined) {
        data.paymentFrequency = dto.payment_frequency;
      }
      if (dto.weekdays_only !== undefined) {
        data.weekdaysOnly = dto.weekdays_only;
      }
      await this.prisma.investmentConfig.update({
        where: { accountId: id },
        data,
      });
    } else {
      if (dto.annual_rate === undefined || dto.payment_frequency === undefined) {
        throw new BadRequestException(
          'annual_rate y payment_frequency son requeridos para crear la configuración',
        );
      }
      await this.prisma.investmentConfig.create({
        data: {
          accountId: id,
          annualRate: new Prisma.Decimal(dto.annual_rate),
          paymentFrequency: dto.payment_frequency,
          weekdaysOnly: dto.weekdays_only ?? false,
          capAmount: null,
        },
      });
    }

    return this.findOne(userId, id);
  }

  // ════════════════ INTERÉS (lo llamará el scheduler en F5) ════════════════

  async calculateAndApplyInterest(
    account: DebitAccount & { investmentConfig: InvestmentConfig | null },
  ): Promise<{ interestApplied: Prisma.Decimal; subAccountCreated: boolean }> {
    const cfg = account.investmentConfig;
    const noop = { interestApplied: ZERO, subAccountCreated: false };
    if (!cfg) return noop;

    const today = civilToday(new Date());
    const dow = today.getUTCDay(); // 0=domingo, 6=sábado
    if (cfg.weekdaysOnly && (dow === 0 || dow === 6)) return noop;

    const day = today.getUTCDate();
    const month = today.getUTCMonth(); // 0-11
    let divisor: number | null = null;
    switch (cfg.paymentFrequency) {
      case 'daily':
        divisor = 365;
        break;
      case 'monthly':
        if (day === 1) divisor = 12;
        break;
      case 'quarterly':
        if (day === 1 && [0, 3, 6, 9].includes(month)) divisor = 4;
        break;
      case 'four_monthly':
        if (day === 1 && [0, 4, 8].includes(month)) divisor = 3;
        break;
      case 'semi_annual':
        if (day === 1 && [0, 6].includes(month)) divisor = 2;
        break;
    }
    if (divisor === null) return noop;

    const periodRate = cfg.annualRate.div(divisor); // porcentaje del periodo
    const interest = account.currentBalance
      .mul(periodRate)
      .div(100)
      .toDecimalPlaces(2);
    if (interest.lessThanOrEqualTo(0)) return noop;

    const cap = cfg.capAmount;
    // Fix H1: si el interés se reparte entre principal y sub, ambas filas
    // comparten operation_id.
    const space0 = cap === null ? null : cap.minus(account.currentBalance);
    const splitsInterest =
      space0 !== null && space0.greaterThan(0) && interest.greaterThan(space0);
    const interestOperationId = splitsInterest ? randomUUID() : null;
    const subAccountCreated = await this.prisma.$transaction(async (tx) => {
      if (cap === null) {
        await tx.debitAccount.update({
          where: { id: account.id },
          data: { currentBalance: { increment: interest } },
        });
        await tx.debitTransaction.create({
          data: {
            accountId: account.id,
            userId: account.userId,
            type: DebitTxType.interest,
            amount: interest,
            description: 'Rendimiento',
            transactionDate: today,
          },
        });
        return false;
      }

      const space = cap.minus(account.currentBalance);
      let toMain = ZERO;
      let toSub = interest;
      if (space.greaterThan(0)) {
        toMain = interest.lessThan(space) ? interest : space;
        toSub = interest.minus(toMain);
        if (toMain.greaterThan(0)) {
          await tx.debitAccount.update({
            where: { id: account.id },
            data: { currentBalance: { increment: toMain } },
          });
          await tx.debitTransaction.create({
            data: {
              accountId: account.id,
              userId: account.userId,
              type: DebitTxType.interest,
              amount: toMain,
              description: 'Rendimiento',
              transactionDate: today,
              operationId: interestOperationId,
            },
          });
        }
      }

      let created = false;
      if (toSub.greaterThan(0)) {
        const { subAccount, wasJustCreated } = await this.getOrCreateSubAccount(
          tx,
          account,
          account.userId,
        );
        created = wasJustCreated;
        await tx.debitAccount.update({
          where: { id: subAccount.id },
          data: { currentBalance: { increment: toSub } },
        });
        await tx.debitTransaction.create({
          data: {
            accountId: subAccount.id,
            userId: account.userId,
            type: DebitTxType.interest,
            amount: toSub,
            description: 'Rendimiento (excedente)',
            transactionDate: today,
            operationId: interestOperationId,
          },
        });
      }
      return created;
    });

    return { interestApplied: interest, subAccountCreated };
  }
}
