import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ExpectedDividendResolutionResponse, ExpectedDividendsResponse, ScheduledEvent } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import type { IdempotencyScope } from '../common/idempotency/idempotency.service';
import { alreadyConfirmed, notFound, validationError } from '../common/rejection';
import { dateStr, money } from '../common/serialize';
import { addDays, civilToday, parseCivilDateOnly } from '../common/timezone';
import { occurrenceKey } from './expected-dividends';
import { expectedResponse, loadExpected, type ExpectedBook } from './expected-dividends-ledger';
import { BrokersService } from './brokers.service';
import type { ConfirmExpectedDividendDto, SkipExpectedDividendDto } from './dto/brokers.dto';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1 — dividendos esperados: consulta, confirmar, omitir, alertas del panel
// y eventos del calendario de avisos locales.
//  - No reusa el motor de recurrentes: su regla no expresa un conjunto libre de
//    meses, una emisora da N ocurrencias (una por casa con títulos) cuyo monto
//    depende de los títulos en la fecha, y las plantillas alimentan la proyección y
//    el presupuesto (esto queda fuera). Sí reusa su patrón: registro + estado en la
//    MISMA tx con la fila bloqueada (FOR UPDATE de la casa de bolsa), ya resuelta →
//    409 ALREADY_CONFIRMED, Idempotency-Key opcional.
//  - Confirmar = dividendo con el neto real al efectivo de la casa (regla de la 10b:
//    no es ingreso hasta el retiro). Omitir = sin movimiento.
// ─────────────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const dmy = (s: string) => s.split('-').reverse().join('/');

@Injectable()
export class ExpectedDividendsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brokers: BrokersService,
  ) {}

  async list(userId: string, now: Date = new Date()): Promise<ExpectedDividendsResponse> {
    return expectedResponse(await loadExpected(this.prisma, userId, civilToday(now)));
  }

  async confirm(userId: string, brokerId: string, dto: ConfirmExpectedDividendDto, idem?: IdempotencyScope, now: Date = new Date()): Promise<ExpectedDividendResolutionResponse> {
    const today = civilToday(now);
    const net = D(dto.net);
    const withheld = D(dto.withheld ?? 0);
    const gross = dto.gross === undefined || dto.gross === null ? null : D(dto.gross);
    if (gross && gross.lt(net)) throw validationError('El bruto no puede ser menor que el neto');
    return this.resolve(userId, brokerId, dto, idem, today, async (tx, occ, ticker) => {
      let date = occ.dueDate;
      if (dto.date) {
        try {
          date = parseCivilDateOnly(dto.date);
        } catch {
          throw validationError('date debe ser una fecha válida (YYYY-MM-DD)');
        }
        if (date > today) throw validationError('El dividendo no puede ser futuro');
      }
      const dividend = await tx.dividend.create({
        data: { userId, brokerId, instrumentId: occ.instrumentId, date, gross, withheld, net, note: dto.note ?? null },
      });
      await tx.broker.update({ where: { id: brokerId }, data: { cashBalance: { increment: net } } });
      return { status: 'confirmed', dividendId: dividend.id, message: `Dividendo de ${ticker} registrado (${money(net)})` };
    });
  }

  async skip(userId: string, brokerId: string, dto: SkipExpectedDividendDto, idem?: IdempotencyScope, now: Date = new Date()): Promise<ExpectedDividendResolutionResponse> {
    return this.resolve(userId, brokerId, dto, idem, civilToday(now), async (_tx, _occ, ticker) => ({
      status: 'skipped',
      dividendId: null,
      message: `Dividendo de ${ticker} omitido`,
    }));
  }

  /** Bloquea la casa, valida que la ocurrencia esté por confirmar y guarda la resolución. */
  private resolve(
    userId: string,
    brokerId: string,
    dto: SkipExpectedDividendDto,
    idem: IdempotencyScope | undefined,
    today: Date,
    apply: (tx: Tx, occ: ExpectedBook['occurrences'][number], ticker: string) => Promise<{ status: 'confirmed' | 'skipped'; dividendId: string | null; message: string }>,
  ): Promise<ExpectedDividendResolutionResponse> {
    const key = occurrenceKey(brokerId, dto.instrument_id, dto.month);
    return this.prisma
      .$transaction(async (tx) => {
        await idem?.begin(tx);
        const owned = await tx.broker.findFirst({ where: { id: brokerId, userId }, select: { id: true } });
        if (!owned) throw notFound('Casa de bolsa no encontrada');
        await tx.$queryRaw`SELECT id FROM brokers WHERE id = ${brokerId} FOR UPDATE`;
        const broker = await tx.broker.findUniqueOrThrow({ where: { id: brokerId } });
        if (broker.archivedAt) throw new ConflictException(`La casa de bolsa "${broker.name}" está archivada`);
        const month = parseCivilDateOnly(`${dto.month}-01`);
        const done = await tx.expectedDividendResolution.findUnique({
          where: { brokerId_instrumentId_month: { brokerId, instrumentId: dto.instrument_id, month } },
        });
        if (done) throw alreadyConfirmed();
        const book = await loadExpected(tx, userId, today);
        const occ = book.occurrences.find((o) => o.key === key);
        if (!occ) throw validationError('Ese dividendo no está por confirmar (sin títulos en la fecha estimada, ya registrado o la emisora ya no paga dividendos)');
        if (!occ.due) throw validationError(`Ese dividendo aún no llega: fecha estimada ${dmy(dateStr(occ.dueDate))}`);
        const ticker = book.instruments.get(occ.instrumentId)!.ticker;
        const r = await apply(tx, occ, ticker);
        await tx.expectedDividendResolution.create({
          data: { userId, brokerId, instrumentId: occ.instrumentId, month, dueDate: occ.dueDate, status: r.status, dividendId: r.dividendId },
        });
        // Su alerta del panel queda leída.
        await tx.scheduledNotification.updateMany({ where: { userId, type: 'dividend_due', referenceId: key, readAt: null }, data: { readAt: new Date() } });
        const body: ExpectedDividendResolutionResponse = {
          ...(await this.brokers.mutationIn(tx, userId, brokerId, r.message)),
          status: r.status,
          dividend_id: r.dividendId,
        };
        await idem?.commit(tx, body);
        return body;
      })
      .catch((e: unknown) => {
        // Dos confirmaciones a la vez: el único (casa, emisora, mes) frena la segunda.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw alreadyConfirmed();
        throw e;
      });
  }

  // ── Avisos ──────────────────────────────────────────────────────────────

  /** Alertas del panel (job de las 08:00): una vez por ocurrencia por confirmar. */
  async dueAlerts(now: Date = new Date()): Promise<{ userId: string; key: string; title: string; message: string }[]> {
    const today = civilToday(now);
    const users = await this.prisma.instrument.findMany({ where: { paysDividends: true }, select: { userId: true }, distinct: ['userId'] });
    const out: { userId: string; key: string; title: string; message: string }[] = [];
    for (const { userId } of users) {
      const book = await loadExpected(this.prisma, userId, today, 0);
      const due = book.occurrences.filter((o) => o.due);
      if (!due.length) continue;
      const sent = await this.prisma.notificationKey.findMany({ // Fase 12-1: registro de enviadas
        where: { userId, type: 'dividend_due', referenceId: { in: due.map((o) => o.key) } },
        select: { referenceId: true },
      });
      const done = new Set(sent.map((s) => s.referenceId));
      for (const o of due) {
        if (done.has(o.key)) continue;
        const ticker = book.instruments.get(o.instrumentId)!.ticker;
        const broker = book.brokers.get(o.brokerId)!.name;
        out.push({
          userId,
          key: o.key,
          title: `Dividendo esperado de ${ticker}`.slice(0, 100),
          message: `${broker}, ${dmy(dateStr(o.dueDate))}: estimado $${money(o.estimated)}. Confírmalo con el neto real que llegó u omítelo.`,
        });
      }
    }
    return out;
  }

  /** Eventos del calendario de avisos locales (fecha estimada, a la hora de Ajustes). */
  async scheduleEvents(userId: string, today: Date, days: number): Promise<ScheduledEvent[]> {
    const book = await loadExpected(this.prisma, userId, today, days);
    const until = addDays(today, days);
    return book.occurrences
      .filter((o) => o.dueDate >= today && o.dueDate <= until)
      .map((o) => {
        const ticker = book.instruments.get(o.instrumentId)!.ticker;
        const date = dateStr(o.dueDate);
        return {
          id: `dividend:${o.key}`,
          type: 'dividend_due',
          date,
          title: `Dividendo esperado: ${ticker}`,
          body: `${book.brokers.get(o.brokerId)!.name}: estimado $${money(o.estimated)}. Confírmalo con el neto real.`,
          target: { screen: 'dividend', id: o.key, date },
          alert: { type: 'dividend_due', reference_id: o.key }, // Fase 12-1: al tocarlo se marca leída
        } satisfies ScheduledEvent;
      });
  }
}
