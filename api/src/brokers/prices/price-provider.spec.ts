import { Prisma } from '@prisma/client';
import { DataBursatilProvider, ManualPriceProvider, PriceProviderError, providerEnvSummary, providerFromEnv, readCotizaciones, shapeOf } from './price-provider';
import { PriceSyncService } from './price-sync.service';

// Fase 10b — el proveedor por omisión es "manual" (sin llamadas externas); el de
// DataBursatil solo con PRICE_PROVIDER y su token, y nunca expone el token.

describe('proveedores de precios (Fase 10b)', () => {
  const TOKEN = 'TOKEN_SECRETO_DE_PRUEBA_123456';

  it('sin configuración = manual; DataBursatil sin token = manual', () => {
    expect(providerFromEnv({})).toBeInstanceOf(ManualPriceProvider);
    expect(providerFromEnv({ PRICE_PROVIDER: 'databursatil' })).toBeInstanceOf(ManualPriceProvider);
    expect(providerFromEnv({ PRICE_PROVIDER: 'databursatil', PRICE_PROVIDER_TOKEN: TOKEN })).toBeInstanceOf(DataBursatilProvider);
    // Fase 10b-1: el nombre anterior ya no se lee.
    expect(providerFromEnv({ PRICE_PROVIDER: 'databursatil', DATABURSATIL_TOKEN: TOKEN })).toBeInstanceOf(ManualPriceProvider);
  });

  it('log de arranque: solo "token presente/ausente", nunca el valor (Fase 10b-1)', () => {
    const on = providerEnvSummary({ PRICE_PROVIDER: 'databursatil', PRICE_PROVIDER_TOKEN: TOKEN });
    expect(on).toBe('[Precios] proveedor databursatil, token presente (activo)');
    expect(on).not.toContain(TOKEN);
    expect(providerEnvSummary({ PRICE_PROVIDER: 'databursatil' })).toBe('[Precios] proveedor databursatil, token ausente (solo manual)');
    expect(providerEnvSummary({})).toBe('[Precios] proveedor manual, token ausente (solo manual)');
  });

  it('APAGADO: ni job ni llamadas externas', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('no debería llamarse');
    });
    const prisma = { instrument: { findMany: jest.fn() }, priceSyncRun: { create: jest.fn() } };
    const registry = { get: () => new ManualPriceProvider() };
    const svc = new PriceSyncService(prisma as never, registry as never, { get: () => null } as never, {} as never);
    expect(svc.schedule('America/Mexico_City', true)).toBe(false); // ni con el scheduler encendido
    expect(await svc.run()).toBeNull();
    expect(prisma.instrument.findMany).not.toHaveBeenCalled();
    expect(prisma.priceSyncRun.create).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('DataBursatil: consulta por lotes de clave con serie, bolsa en minúsculas; omite SIC', async () => {
    const urls: string[] = [];
    const fetchImpl = jest.fn(async (url: string) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => ({ 'WALMEX*': { bmv: { u: 62.15, f: '2026-11-27 15:00:00' } }, FUNO11: { biva: { u: '25.4', f: '2026-11-27 14:00:00' } } }) };
    });
    const p = new DataBursatilProvider(TOKEN, fetchImpl);
    const r = await p.fetchLatest([
      { ticker: 'WALMEX*', market: 'BMV' },
      { ticker: 'FUNO11', market: 'BIVA' },
      { ticker: 'AAPL*', market: 'SIC' },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(urls[0]).toContain('concepto=u&emisora_serie=WALMEX*%2CFUNO11&bolsa=BMV%2CBIVA');
    expect(r.quotes).toEqual([
      { ticker: 'WALMEX*', market: 'BMV', price: new Prisma.Decimal('62.15'), date: '2026-11-27' },
      { ticker: 'FUNO11', market: 'BIVA', price: new Prisma.Decimal('25.4'), date: '2026-11-27' },
    ]);
    expect([r.missing, r.invalid]).toEqual([[], []]);
  });

  it('errores con código fijo: nunca la URL ni el token', async () => {
    const failing = new DataBursatilProvider(TOKEN, async (url: string) => {
      throw new Error(`fetch failed ${url}`);
    });
    const e = await failing.fetchLatest([{ ticker: 'X', market: 'BMV' }]).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PriceProviderError);
    expect((e as Error).message).toBe('NETWORK');
    expect(JSON.stringify(e)).not.toContain(TOKEN);
    const http = (status: number) => new DataBursatilProvider(TOKEN, async () => ({ ok: false, status, json: async () => ({}) }));
    await expect(http(401).fetchLatest([{ ticker: 'X', market: 'BMV' }])).rejects.toMatchObject({ code: 'TOKEN' });
    await expect(http(429).fetchLatest([{ ticker: 'X', market: 'BMV' }])).rejects.toMatchObject({ code: 'LIMIT' });
    await expect(http(500).fetchLatest([{ ticker: 'X', market: 'BMV' }])).rejects.toMatchObject({ code: 'HTTP_500' });
    expect(() => readCotizaciones('basura', [])).toThrow(PriceProviderError);
    // Precio 0 o sin fecha: inválido (no se inventa la fecha).
    expect(readCotizaciones({ X: { bmv: { u: 0, f: '2026-11-30' } }, Y: { bmv: { u: 5 } } }, [{ ticker: 'X', market: 'BMV' }, { ticker: 'Y', market: 'BMV' }]).invalid).toHaveLength(2);
  });

  it('forma sin valores ni token', () => {
    const shape = shapeOf({ error: 'Token inválido', [TOKEN]: 1, BMV: { 'WALMEX*': { u: 61.5, f: '2026-11-30' } } }, TOKEN);
    expect(shape).toBe('{error:str,<redactado>:num,BMV:{WALMEX*:{u:num,f:str}}}');
    expect(shape).not.toContain(TOKEN);
    expect(shape).not.toContain('61.5');
  });
});
