import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CronJob } from 'cron';
import { PrismaService } from '../../prisma/prisma.service';
import { CONFIG_TIMEZONE_CHANGED, InstanceConfigService } from '../../instance-config/instance-config.service';
import { addDays, civilToday, parseCivilDateOnly } from '../../common/timezone';
import { dateStr } from '../../common/serialize';
import { NotificationsService } from '../../notifications/notifications.service';
import { PriceProviderError, priceErrorText, PriceProviderRegistry, providerEnvSummary, type PriceQuery } from './price-provider';

// Fase 10b — job diario de precios (lunes a viernes, 17:30 de la instancia: después
// del cierre). Se registra SOLO si el scheduler está encendido (regla de siempre:
// SCHEDULER_ENABLED distinto de "false") Y el proveedor está activo. Un fallo no
// rompe nada: queda en price_sync_runs y en el log (código fijo, sin token ni URL).
// El precio manual de un día nunca se pisa.
// Fase 10b-1.1: errores distinguibles (token, límite del plan, forma inesperada; por
// emisora: no encontrada), sin guardar precios con fecha inventada; una corrida que no
// guarda ningún precio es `error`; 3 días seguidos con error → alerta en el panel.

export const FAILURE_DAYS = 3;

const SCHEDULER_ENABLED = process.env.SCHEDULER_ENABLED !== 'false';
export const PRICE_SYNC_CRON = '30 17 * * 1-5';

@Injectable()
export class PriceSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PriceSyncService.name);
  private job: CronJob | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: PriceProviderRegistry,
    private readonly config: InstanceConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  onApplicationBootstrap(): void {
    this.logger.log(providerEnvSummary());
    this.schedule(this.config.get()?.timezone ?? process.env.TZ_SCHEDULER ?? 'UTC');
  }

  onModuleDestroy(): void {
    this.job?.stop();
  }

  @OnEvent(CONFIG_TIMEZONE_CHANGED)
  handleTimezoneChanged(tz: string): void {
    this.schedule(tz);
  }

  /** true si quedó registrado (para pruebas). */
  schedule(timezone: string, enabled = SCHEDULER_ENABLED): boolean {
    this.job?.stop();
    this.job = null;
    if (!enabled || !this.registry.get().active) return false;
    this.job = new CronJob(PRICE_SYNC_CRON, () => void this.run().catch((e) => this.logger.error(`[Precios] falló: ${e instanceof PriceProviderError ? e.code : 'ERROR'}`)), null, true, timezone);
    return true;
  }

  /** Trae el último precio de los instrumentos de BMV/BIVA de todos los usuarios. */
  async run(now: Date = new Date()): Promise<{ status: string; fetched: number; error?: string; missing?: string[] } | null> {
    const provider = this.registry.get();
    if (!provider.active) return null; // manual: sin llamadas externas
    const instruments = await this.prisma.instrument.findMany({ where: { market: { in: ['BMV', 'BIVA'] } } });
    const queries = [...new Map(instruments.map((i) => [`${i.ticker}|${i.market}`, { ticker: i.ticker, market: i.market }])).values()];
    const run = await this.prisma.priceSyncRun.create({ data: { provider: provider.id, status: 'running' } });
    const label = (q: PriceQuery) => `${q.ticker} (${q.market})`;
    let fetched = 0;
    let result: { status: string; fetched: number; error?: string; missing?: string[] };
    try {
      const r = queries.length ? await provider.fetchLatest(queries) : { quotes: [], missing: [], invalid: [] };
      const today = civilToday(now);
      for (const q of r.quotes) {
        let date: Date;
        try {
          date = parseCivilDateOnly(q.date);
        } catch {
          r.invalid.push(q);
          continue;
        }
        if (date.getTime() > today.getTime()) {
          r.invalid.push(q); // fecha futura: no se guarda un precio con fecha inventada
          continue;
        }
        for (const i of instruments.filter((x) => x.ticker === q.ticker && x.market === q.market)) {
          const existing = await this.prisma.instrumentPrice.findUnique({ where: { instrumentId_date: { instrumentId: i.id, date } } });
          if (existing?.source === 'manual') continue;
          await this.prisma.instrumentPrice.upsert({
            where: { instrumentId_date: { instrumentId: i.id, date } },
            create: { userId: i.userId, instrumentId: i.id, date, price: q.price, source: 'provider' },
            update: { price: q.price, source: 'provider' },
          });
          fetched++;
        }
      }
      for (const m of r.missing) this.logger.warn(`[Precios] emisora no encontrada en el proveedor: ${label(m)} (revisa la clave con su serie, p. ej. WALMEX*, AMXB)`);
      for (const m of r.invalid) this.logger.warn(`[Precios] sin precio válido para ${label(m)} (sin precio > 0 o sin fecha): no se guardó`);
      const problem = r.missing.length ? 'NOT_FOUND' : r.invalid.length ? 'SHAPE' : null;
      const status = queries.length && !fetched ? 'error' : fetched >= instruments.length ? 'ok' : 'partial';
      const code = status === 'ok' ? null : (problem ?? 'NOT_FOUND');
      await this.prisma.priceSyncRun.update({ where: { id: run.id }, data: { status, fetched, errorCode: code, finishedAt: new Date() } });
      this.logger.log(`[Precios] ${status}: ${fetched}/${instruments.length}${code ? ` (${priceErrorText(code)})` : ''}`);
      result = { status, fetched, ...(code ? { error: code } : {}), ...(r.missing.length ? { missing: r.missing.map((m) => m.ticker) } : {}) };
    } catch (e) {
      const code = e instanceof PriceProviderError ? e.code : 'ERROR';
      await this.prisma.priceSyncRun.update({ where: { id: run.id }, data: { status: 'error', fetched, errorCode: code, finishedAt: new Date() } });
      const shape = e instanceof PriceProviderError && e.shape ? `; forma: ${e.shape}` : '';
      this.logger.warn(`[Precios] error ${code}: ${priceErrorText(code)}${shape}`);
      result = { status: 'error', fetched, error: code };
    }
    await this.failureAlert(now).catch(() => this.logger.warn('[Precios] no se pudo evaluar la alerta de fallas'));
    return result;
  }

  /**
   * Alerta en el panel cuando las corridas de los últimos FAILURE_DAYS días con corrida
   * (la última de cada día) terminaron en error. Una vez por racha (referencia = primer
   * día de la racha), a los usuarios con emisoras de BMV/BIVA.
   */
  async failureAlert(now: Date = new Date()): Promise<number> {
    const runs = await this.prisma.priceSyncRun.findMany({
      where: { startedAt: { gte: addDays(civilToday(now), -45) }, status: { not: 'running' } },
      orderBy: { startedAt: 'desc' },
    });
    const byDay = new Map<string, (typeof runs)[number]>(); // último de cada día
    for (const r of runs) {
      const d = dateStr(civilToday(r.startedAt));
      if (!byDay.has(d)) byDay.set(d, r);
    }
    const days = [...byDay.entries()]; // del más reciente al más antiguo
    if (days.length < FAILURE_DAYS || !days.slice(0, FAILURE_DAYS).every(([, r]) => r.status === 'error')) return 0;
    let first = FAILURE_DAYS - 1;
    while (first + 1 < days.length && days[first + 1]![1].status === 'error') first++;
    const ref = `price-sync:${days[first]![0]}`;
    const code = days[0]![1].errorCode ?? 'ERROR';
    const users = await this.prisma.instrument.findMany({ where: { market: { in: ['BMV', 'BIVA'] } }, select: { userId: true }, distinct: ['userId'] });
    let sent = 0;
    for (const { userId } of users) {
      const done = await this.prisma.notificationKey.findFirst({ where: { userId, type: 'price_sync_failed', referenceId: ref } }); // Fase 12-1
      if (done) continue;
      await this.notifications.send({
        userId,
        type: 'price_sync_failed',
        title: `Los precios automáticos fallaron ${FAILURE_DAYS} días seguidos`,
        message: `Motivo: ${priceErrorText(code)}. Mientras se corrige, registra los precios a mano.`,
        referenceId: ref,
        referenceType: 'price_sync',
      });
      sent++;
    }
    if (sent) this.logger.warn(`[Precios] alerta: ${FAILURE_DAYS} días seguidos con error (${code})`);
    return sent;
  }
}
