import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '@prisma/client';
import { DataBursatilProvider, errorCodeOf, ManualPriceProvider, PriceProviderError, readCotizaciones, type PriceQuery } from './price-provider';
import { FAILURE_DAYS, PriceSyncService } from './price-sync.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1.1 — pruebas de contrato del adaptador de DataBursatil contra respuestas
// guardadas en __fixtures__/databursatil (sin red ni token). `real-*` = capturadas
// en dev; `synthetic-*` = forma supuesta (su documentación no publica los errores).
// ─────────────────────────────────────────────────────────────────────────

const TOKEN = 'TOKEN_SECRETO_DE_PRUEBA_123456';
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, '__fixtures__/databursatil', name), 'utf8'));
const W: PriceQuery = { ticker: 'WALMEX*', market: 'BMV' };
const reply = (body: unknown, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });

describe('DataBursatil — contrato con respuestas reales y de error', () => {
  it('éxito real: bolsa en minúsculas; precio y fecha (sin la hora) de la bolsa del instrumento', () => {
    const r = readCotizaciones(fixture('real-ok-walmex.json'), [W, { ticker: 'WALMEX*', market: 'BIVA' }]);
    expect(r.quotes).toEqual([
      { ticker: 'WALMEX*', market: 'BMV', price: new Prisma.Decimal('53.44'), date: '2026-11-30' },
      { ticker: 'WALMEX*', market: 'BIVA', price: new Prisma.Decimal('53.35'), date: '2026-11-30' },
    ]);
    expect([r.missing, r.invalid]).toEqual([[], []]);
  });

  it('varias emisoras reales y una inexistente: 3 precios y 1 no encontrada', () => {
    const q: PriceQuery[] = ['WALMEX*', 'AMXB', 'FEMSAUBD', 'ZZNOEXISTE9'].map((ticker) => ({ ticker, market: 'BMV' }));
    const r = readCotizaciones(fixture('real-ok-multi-missing.json'), q);
    expect(r.quotes.map((x) => x.ticker)).toEqual(['WALMEX*', 'AMXB', 'FEMSAUBD']);
    expect(r.quotes.every((x) => x.price.gt(0) && /^\d{4}-\d{2}-\d{2}$/.test(x.date))).toBe(true);
    expect(r.missing).toEqual([{ ticker: 'ZZNOEXISTE9', market: 'BMV' }]);
  });

  it('token inválido o ausente, límite del plan y forma inesperada: código propio, también con 200', async () => {
    const tok = await new DataBursatilProvider(TOKEN, reply(fixture('synthetic-token.json'))).fetchLatest([W]).catch((e: unknown) => e);
    expect(tok).toMatchObject({ code: 'TOKEN' });
    const lim = await new DataBursatilProvider(TOKEN, reply(fixture('synthetic-limit.json'))).fetchLatest([W]).catch((e: unknown) => e);
    expect(lim).toMatchObject({ code: 'LIMIT' });
    const shape = await new DataBursatilProvider(TOKEN, reply(fixture('synthetic-shape.json'))).fetchLatest([W]).catch((e: unknown) => e);
    expect(shape).toMatchObject({ code: 'SHAPE' });
    expect((shape as PriceProviderError).shape).toBe('{resultado:arr[1]({clave:str,valor:num})}');
    expect((shape as PriceProviderError).shape).not.toContain('53.44');
    // Con estado HTTP de error y el mismo cuerpo: igual.
    await expect(new DataBursatilProvider(TOKEN, reply(fixture('synthetic-token.json'), 403)).fetchLatest([W])).rejects.toMatchObject({ code: 'TOKEN' });
    expect([errorCodeOf('Error interno'), errorCodeOf({ mensaje: 'La emisora no existe' })]).toEqual(['PROVIDER_ERROR', 'NOT_FOUND']);
  });

  it('un lote rechazado por una emisora inexistente se consulta una por una', async () => {
    const calls: string[] = [];
    const real = fixture('real-ok-walmex.json');
    const p = new DataBursatilProvider(TOKEN, async (url: string) => {
      const serie = new URL(url).searchParams.get('emisora_serie')!;
      calls.push(serie);
      if (serie.includes('ZZZ')) return { ok: true, status: 200, json: async () => ({ error: 'Emisora no encontrada' }) };
      return { ok: true, status: 200, json: async () => real };
    });
    const r = await p.fetchLatest([W, { ticker: 'ZZZ', market: 'BMV' }]);
    expect(calls).toEqual(['WALMEX*,ZZZ', 'WALMEX*', 'ZZZ']);
    expect(r.quotes.map((x) => x.ticker)).toEqual(['WALMEX*']);
    expect(r.missing).toEqual([{ ticker: 'ZZZ', market: 'BMV' }]);
  });
});

describe('job de precios (10b-1.1): sin precios falsos, corrida en error y alerta de 3 días', () => {
  const instruments = [{ id: 'i1', userId: 'u1', ticker: 'WALMEX*', market: 'BMV' }];
  function svc(providerFetch: () => Promise<unknown>, runs: { startedAt: Date; status: string; errorCode: string | null }[] = []) {
    const prisma = {
      instrument: { findMany: jest.fn(async () => instruments) },
      priceSyncRun: { create: jest.fn(async () => ({ id: 'run' })), update: jest.fn(async () => ({})), findMany: jest.fn(async () => runs) },
      instrumentPrice: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => ({})) },
      notificationKey: { findFirst: jest.fn(async () => null) }, // Fase 12-1: registro de enviadas
    };
    const notifications = { send: jest.fn(async () => ({})) };
    const provider = new DataBursatilProvider(TOKEN, providerFetch as never);
    const s = new PriceSyncService(prisma as never, { get: () => provider } as never, { get: () => null } as never, notifications as never);
    return { s, prisma, notifications };
  }
  const NOW = new Date('2026-12-01T00:00:00.000Z'); // 30/11/2026 18:00 (UTC-6)

  it('éxito real → precio con fuente "proveedor" y la fecha del proveedor', async () => {
    const { s, prisma } = svc(reply(fixture('real-ok-walmex.json')));
    expect(await s.run(NOW)).toEqual({ status: 'ok', fetched: 1 });
    expect(prisma.instrumentPrice.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ price: new Prisma.Decimal('53.44'), source: 'provider', date: new Date('2026-11-30T00:00:00.000Z') }) }));
  });

  it('token inválido → corrida en error, sin guardar nada; fecha futura → no se guarda', async () => {
    const bad = svc(reply(fixture('synthetic-token.json')));
    expect(await bad.s.run(NOW)).toEqual({ status: 'error', fetched: 0, error: 'TOKEN' });
    expect(bad.prisma.instrumentPrice.upsert).not.toHaveBeenCalled();
    expect(bad.prisma.priceSyncRun.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'error', errorCode: 'TOKEN' }) }));
    const future = svc(reply({ 'WALMEX*': { bmv: { u: 50, f: '2026-12-25 10:00:00' } } }));
    expect(await future.s.run(NOW)).toEqual({ status: 'error', fetched: 0, error: 'SHAPE' });
    expect(future.prisma.instrumentPrice.upsert).not.toHaveBeenCalled();
  });

  it(`${FAILURE_DAYS} días seguidos con error → una alerta por racha; con un día bueno en medio, no`, async () => {
    const day = (d: string, status: string, errorCode: string | null = 'TOKEN') => ({ startedAt: new Date(`${d}T23:30:00.000Z`), status, errorCode });
    const streak = [day('2026-11-30', 'error'), day('2026-11-27', 'error'), day('2026-11-26', 'error'), day('2026-11-25', 'ok', null)];
    const a = svc(reply({}), streak);
    expect(await a.s.failureAlert(NOW)).toBe(1);
    expect(a.notifications.send).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', type: 'price_sync_failed', referenceId: 'price-sync:2026-11-26' }));
    expect(JSON.stringify(a.notifications.send.mock.calls)).toContain('token inválido o ausente');
    const b = svc(reply({}), [day('2026-11-30', 'error'), day('2026-11-27', 'partial', 'NOT_FOUND'), day('2026-11-26', 'error')]);
    expect(await b.s.failureAlert(NOW)).toBe(0);
    // Manual: el registro no llama nada.
    expect(new ManualPriceProvider().active).toBe(false);
  });
});
