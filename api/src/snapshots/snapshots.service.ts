import { Injectable, Logger } from '@nestjs/common';
import { Prisma, SnapshotSource } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SummaryService } from '../summary/summary.service';
import { addDays, civilMinutesOfDay, civilToday, dateOnly } from '../common/timezone';
import { dayRange, reconstructDailyCloses, type DayClose } from './daily-reconstruct';
import { loadReconInputs } from './daily-inputs';

// Ventana de captura EN VIVO del job diario: antes de los jobs de 00:05
// (intereses/rollover). Fuera de ella (job tardío, trigger manual) los saldos
// en vivo ya incluyen movimientos del día → el cierre de ayer se reconstruye.
const LIVE_WINDOW_MINUTES = 5;
// Tope del catch-up (días) para no reconstruir indefinidamente.
const MAX_CATCHUP_DAYS = 366;

export function isLiveCaptureWindow(now: Date): boolean {
  return civilMinutesOfDay(now) < LIVE_WINDOW_MINUTES; // hora civil de la instancia
}

export interface DailyCaptureSummary {
  auto: number;
  late: number;
  skipped: number;
}

const ZERO = new Prisma.Decimal(0);

@Injectable()
export class SnapshotsService {
  private readonly logger = new Logger(SnapshotsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly summary: SummaryService,
  ) {}

  // debit_total = Σ current_balance de TODAS las cuentas de débito del usuario
  // (principales + sub-apartados). Fix P1.
  async debitTotal(userId: string): Promise<Prisma.Decimal> {
    const agg = await this.prisma.debitAccount.aggregate({
      where: { userId },
      _sum: { currentBalance: true },
    });
    return agg._sum.currentBalance ?? ZERO;
  }

  // Job diario (00:01, antes de intereses/rollover de 00:05). Catch-up
  // idempotente: crea el snapshot del mes en curso si falta. source='auto' el
  // día 1; 'late' cualquier otro día (el servidor estuvo caído el día 1). Un
  // fallo por usuario se registra sin tumbar el resto.
  async captureMonthlySnapshots(): Promise<{ created: number; skipped: number }> {
    const today = civilToday(new Date());
    const monthStart = dateOnly(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      1,
    );
    const isDay1 = today.getUTCDate() === 1;

    const users = await this.prisma.user.findMany({ select: { id: true } });
    let created = 0;
    let skipped = 0;

    for (const u of users) {
      try {
        const existing = await this.prisma.monthlySnapshot.findUnique({
          where: { userId_month: { userId: u.id, month: monthStart } },
        });
        if (existing) {
          skipped++;
          continue;
        }

        const debit = await this.debitTotal(u.id);
        // Reutiliza la MISMA fórmula de GET /api/summary (net_position y
        // deuda_total_credito con cuotas futuras, Fix N) — no se duplica.
        const summary = await this.summary.getSnapshot(u.id);

        await this.prisma.monthlySnapshot.create({
          data: {
            userId: u.id,
            month: monthStart,
            debitTotal: debit,
            netPosition: new Prisma.Decimal(summary.net_position ?? '0'),
            creditDebtTotal: new Prisma.Decimal(
              summary.credit.deuda_total_credito ?? '0',
            ),
            // Fase 10a-1: capital a plazo (Seguimiento mensual = disponible + a plazo).
            termTotal: new Prisma.Decimal(summary.liquidity?.term ?? '0'),
            // Fase 10a-2: patrimonio total del día 1 (los meses anteriores quedan en NULL).
            netWorth: summary.net_worth ? new Prisma.Decimal(summary.net_worth.total) : null,
            source: isDay1 ? SnapshotSource.auto : SnapshotSource.late,
          },
        });
        created++;
      } catch (e) {
        this.logger.error(
          `captureMonthlySnapshots falló para el usuario ${u.id}`,
          e as Error,
        );
      }
    }

    this.logger.log(
      `Snapshots mensuales: ${created} creados, ${skipped} ya existentes`,
    );
    return { created, skipped };
  }

  // ───────────── Snapshot DIARIO (Fase 3b) ─────────────
  // Job de 00:01 del día D → guarda el CIERRE de D−1 (date = D−1), antes de los
  // intereses de 00:05. En la ventana en vivo: source=auto con deuda/neta de
  // SummaryService (misma fórmula del dashboard, sin duplicarla). Catch-up
  // idempotente: los días faltantes entre la última foto y D−1 se reconstruyen
  // (solo débito, source=late, deuda/neta null). Nunca sobrescribe.
  async captureDailySnapshots(now: Date = new Date()): Promise<DailyCaptureSummary> {
    const today = civilToday(now);
    const target = addDays(today, -1);
    const live = isLiveCaptureWindow(now);
    const users = await this.prisma.user.findMany({ select: { id: true } });
    const summary: DailyCaptureSummary = { auto: 0, late: 0, skipped: 0 };

    for (const u of users) {
      try {
        const exists = await this.prisma.dailySnapshot.findUnique({
          where: { userId_date: { userId: u.id, date: target } },
        });
        if (exists) {
          summary.skipped++;
          continue;
        }
        const last = await this.prisma.dailySnapshot.findFirst({
          where: { userId: u.id, date: { lt: target } },
          orderBy: { date: 'desc' },
        });
        // Sin ninguna foto previa (nunca corrió el backfill) solo se toma ayer.
        let missing = last ? dayRange(addDays(last.date, 1), addDays(target, -1)) : [];
        if (missing.length > MAX_CATCHUP_DAYS) missing = missing.slice(-MAX_CATCHUP_DAYS);
        if (!live) missing = [...missing, target];

        if (missing.length > 0) {
          const inputs = await loadReconInputs(this.prisma, u.id);
          const closes = reconstructDailyCloses(
            inputs.accounts,
            inputs.movements,
            inputs.differences,
            missing,
          );
          for (const close of closes) {
            if (await this.writeDay(u.id, close, SnapshotSource.late, null)) summary.late++;
          }
        }

        if (live) {
          const accounts = await this.prisma.debitAccount.findMany({
            where: { userId: u.id },
            select: { id: true, name: true, parentId: true, currentBalance: true },
          });
          let total = ZERO;
          for (const a of accounts) total = total.plus(a.currentBalance);
          const snap = await this.summary.getSnapshot(u.id);
          const ok = await this.writeDay(
            u.id,
            {
              date: target,
              total,
              accounts: accounts.map((a) => ({
                accountId: a.id,
                name: a.name,
                parentId: a.parentId,
                balance: a.currentBalance,
              })),
            },
            SnapshotSource.auto,
            {
              creditDebtTotal: new Prisma.Decimal(snap.credit.deuda_total_credito),
              netPosition: new Prisma.Decimal(snap.net_position),
            },
          );
          if (ok) summary.auto++;
        }
      } catch (e) {
        this.logger.error(`captureDailySnapshots falló para el usuario ${u.id}`, e as Error);
      }
    }

    this.logger.log(
      `Snapshots diarios: ${summary.auto} en vivo, ${summary.late} reconstruidos (late), ${summary.skipped} ya existentes`,
    );
    return summary;
  }

  // Escribe el día (foto + saldos por cuenta) en una transacción. Idempotente:
  // si la foto ya existe no hace nada (devuelve false).
  private async writeDay(
    userId: string,
    close: DayClose,
    source: SnapshotSource,
    debt: { creditDebtTotal: Prisma.Decimal; netPosition: Prisma.Decimal } | null,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const exists = await tx.dailySnapshot.findUnique({
        where: { userId_date: { userId, date: close.date } },
      });
      if (exists) return false;
      await tx.dailySnapshot.create({
        data: {
          userId,
          date: close.date,
          debitTotal: close.total,
          creditDebtTotal: debt?.creditDebtTotal ?? null,
          netPosition: debt?.netPosition ?? null,
          source,
        },
      });
      if (close.accounts.length > 0) {
        await tx.dailyAccountBalance.createMany({
          data: close.accounts.map((a) => ({
            userId,
            accountId: a.accountId,
            accountName: a.name,
            parentAccountId: a.parentId,
            date: close.date,
            balance: a.balance,
          })),
          skipDuplicates: true,
        });
      }
      return true;
    });
  }
}

