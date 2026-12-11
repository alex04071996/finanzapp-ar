import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { InstrumentMarket, PriceProviderId, PriceProviderStatus } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — proveedores de precios intercambiables.
//  - "manual" (por omisión): no hace llamadas; los precios se capturan a mano.
//  - "databursatil": APAGADO salvo configuración (PRICE_PROVIDER=databursatil y el
//    token PRICE_PROVIDER_TOKEN como secreto en el CT; Fase 10b-1: nombre genérico).
//    El token viaja en la URL
//    (así lo pide su API): NUNCA se registra la URL ni el token; los errores se
//    guardan con un código fijo.
//  - Solo BMV y BIVA (su API no documenta el SIC: esos precios, a mano).
// Términos (2024-05-13): uso educativo/no comercial, cuenta de UN usuario, sin
// garantía de exactitud ni para decisiones de inversión → "precio de referencia".
// ─────────────────────────────────────────────────────────────────────────

export interface PriceQuery {
  ticker: string;
  market: InstrumentMarket;
}
export interface PriceQuote extends PriceQuery {
  price: Prisma.Decimal;
  date: string; // YYYY-MM-DD (de la fecha del proveedor; sin ella no hay precio)
}
/** Resultado de una consulta: precios válidos, emisoras no encontradas y respuestas inválidas por emisora. */
export interface PriceFetchResult {
  quotes: PriceQuote[];
  missing: PriceQuery[]; // NOT_FOUND: el proveedor no la conoce
  invalid: PriceQuery[]; // la emisora vino, pero sin precio > 0 o sin fecha legible
}

/**
 * Fase 10b-1.1 — errores del proveedor con código fijo (nunca el token, la URL ni el
 * texto del proveedor):
 *  TOKEN (ausente o inválido) · LIMIT (límite del plan / créditos) · SHAPE (forma
 *  inesperada) · PROVIDER_ERROR (error sin clasificar) · NETWORK · TIMEOUT · HTTP_xxx.
 * NOT_FOUND es por emisora (no detiene la corrida).
 */
export class PriceProviderError extends Error {
  constructor(
    readonly code: string,
    readonly shape?: string, // SHAPE: forma de la respuesta (llaves y tipos, sin valores)
  ) {
    super(code);
  }
}

export const PRICE_ERROR_TEXT: Record<string, string> = {
  TOKEN: 'token inválido o ausente: revisa PRICE_PROVIDER_TOKEN',
  LIMIT: 'límite del plan del proveedor (créditos agotados)',
  SHAPE: 'respuesta con forma inesperada',
  PROVIDER_ERROR: 'el proveedor respondió con un error',
  NETWORK: 'sin conexión con el proveedor',
  TIMEOUT: 'el proveedor no respondió a tiempo',
  NOT_FOUND: 'emisoras no encontradas en el proveedor (revisa la clave con su serie)',
};
export const priceErrorText = (code: string): string => PRICE_ERROR_TEXT[code] ?? (code.startsWith('HTTP_') ? `el proveedor respondió ${code.slice(5)}` : code);

export interface PriceProvider {
  readonly id: PriceProviderId;
  readonly active: boolean;
  supports(market: InstrumentMarket): boolean;
  fetchLatest(items: PriceQuery[]): Promise<PriceFetchResult>;
}

export class ManualPriceProvider implements PriceProvider {
  readonly id = 'manual' as const;
  readonly active = false;
  supports(): boolean {
    return false;
  }
  async fetchLatest(): Promise<PriceFetchResult> {
    return { quotes: [], missing: [], invalid: [] };
  }
}

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * DataBursatil — `GET /v2/cotizaciones?token&concepto=u&emisora_serie=A,B&bolsa=BMV,BIVA`
 * (hasta 50 claves por consulta). Clave = emisora con la serie PEGADA, como la guarda
 * `instruments.ticker` (`WALMEX*`, `AMXB`, `GMEXICOB`). Respuesta real (2026-11-30):
 * `{"WALMEX*": {"bmv": {"u": 53.44, "f": "2026-11-30 14:15:00"}, "biva": {…}}}` — las
 * bolsas llegan en MINÚSCULAS (la causa del 0/4 de la 10b-1).
 */
export class DataBursatilProvider implements PriceProvider {
  readonly id = 'databursatil' as const;
  readonly active = true;
  static readonly BASE = 'https://api.databursatil.com/v2/cotizaciones';
  static readonly BATCH = 50; // su límite de emisoras por consulta

  constructor(
    private readonly token: string,
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
    private readonly timeoutMs = 15_000,
  ) {}

  supports(market: InstrumentMarket): boolean {
    return market === 'BMV' || market === 'BIVA';
  }

  async fetchLatest(items: PriceQuery[]): Promise<PriceFetchResult> {
    const wanted = items.filter((i) => this.supports(i.market));
    const out: PriceFetchResult = { quotes: [], missing: [], invalid: [] };
    for (let k = 0; k < wanted.length; k += DataBursatilProvider.BATCH) {
      const r = await this.batch(wanted.slice(k, k + DataBursatilProvider.BATCH));
      out.quotes.push(...r.quotes);
      out.missing.push(...r.missing);
      out.invalid.push(...r.invalid);
    }
    return out;
  }

  private async batch(batch: PriceQuery[]): Promise<PriceFetchResult> {
    try {
      return readCotizaciones(await this.get(batch), batch, this.token);
    } catch (e) {
      // Un lote rechazado por una emisora inexistente: se consulta una por una para aislarla.
      if (e instanceof PriceProviderError && e.code === 'NOT_FOUND') {
        if (batch.length === 1) return { quotes: [], missing: batch, invalid: [] };
        const out: PriceFetchResult = { quotes: [], missing: [], invalid: [] };
        for (const one of batch) {
          const r = await this.batch([one]);
          out.quotes.push(...r.quotes);
          out.missing.push(...r.missing);
          out.invalid.push(...r.invalid);
        }
        return out;
      }
      throw e;
    }
  }

  private async get(batch: PriceQuery[]): Promise<unknown> {
    const tickers = [...new Set(batch.map((b) => b.ticker))];
    const qs = new URLSearchParams({ token: this.token, concepto: 'u', emisora_serie: tickers.join(','), bolsa: 'BMV,BIVA' });
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(`${DataBursatilProvider.BASE}?${qs.toString()}`, { signal: AbortSignal.timeout(this.timeoutMs), headers: { accept: 'application/json' } });
    } catch (e) {
      throw new PriceProviderError(e instanceof Error && e.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK');
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = undefined;
    }
    if (!res.ok) {
      const fromBody = body !== undefined ? errorCodeOf(body) : null;
      if (fromBody) throw new PriceProviderError(fromBody);
      if (res.status === 401 || res.status === 403) throw new PriceProviderError('TOKEN');
      if (res.status === 402 || res.status === 429) throw new PriceProviderError('LIMIT');
      throw new PriceProviderError(`HTTP_${res.status}`);
    }
    if (body === undefined) throw new PriceProviderError('SHAPE', 'no-json');
    return body;
  }
}

/** Forma de un JSON (llaves saneadas y tipos, 3 niveles, 6 llaves por nivel), sin valores. */
export function shapeOf(v: unknown, secret = '', depth = 0): string {
  if (Array.isArray(v)) return depth >= 3 ? 'arr' : `arr[${v.length}](${v.length ? shapeOf(v[0], secret, depth + 1) : ''})`;
  if (v === null) return 'null';
  if (typeof v !== 'object') return typeof v === 'number' ? 'num' : typeof v === 'string' ? 'str' : typeof v;
  if (depth >= 3) return 'obj';
  const keys = Object.keys(v as object);
  const safe = (k: string) => (secret && k.includes(secret) ? '<redactado>' : k.replace(/[^A-Za-z0-9*._-]/g, '?').slice(0, 20));
  const parts = keys.slice(0, 6).map((k) => `${safe(k)}:${shapeOf((v as Record<string, unknown>)[k], secret, depth + 1)}`);
  return `{${parts.join(',')}${keys.length > 6 ? `,…+${keys.length - 6}` : ''}}`;
}

const ERROR_KEYS = ['error', 'errores', 'mensaje', 'message', 'msg', 'detail', 'detalle'];

/** Código de un cuerpo de error del proveedor (también cuando llega con 200); null si no lo es. */
export function errorCodeOf(body: unknown): string | null {
  let text: string | null = null;
  if (typeof body === 'string') text = body;
  else if (body && typeof body === 'object' && !Array.isArray(body)) {
    const o = body as Record<string, unknown>;
    const k = Object.keys(o).find((x) => ERROR_KEYS.includes(x.toLowerCase()) && (typeof o[x] === 'string' || typeof o[x] === 'object'));
    if (k) text = typeof o[k] === 'string' ? (o[k] as string) : JSON.stringify(o[k]);
  }
  if (text === null) return null;
  const t = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/token|autentic|autoriz|api ?key/.test(t)) return 'TOKEN';
  if (/credito|limite|cuota|plan|excedid|agotad/.test(t)) return 'LIMIT';
  if (/emisora|no encontr|no exist|not found|inexistente/.test(t)) return 'NOT_FOUND';
  return 'PROVIDER_ERROR';
}

/**
 * Lee la respuesta de cotizaciones (contrato probado con respuestas reales). Por emisora:
 * `{CLAVE: {bmv|biva: {u, f}}}` sin distinguir mayúsculas (también `{CLAVE: {u, f}}`).
 *  - precio = `u` numérico > 0; fecha = la parte YYYY-MM-DD de `f` (sin ella: inválida,
 *    no se guarda un precio con fecha inventada);
 *  - clave ausente → no encontrada; cuerpo de error → su código; ninguna clave pedida y
 *    llaves desconocidas → SHAPE (con la forma, sin valores).
 */
export function readCotizaciones(body: unknown, wanted: PriceQuery[], secret = ''): PriceFetchResult {
  const err = errorCodeOf(body);
  if (err) throw new PriceProviderError(err);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PriceProviderError('SHAPE', shapeOf(body, secret));
  const root = body as Record<string, unknown>;
  const get = (o: Record<string, unknown>, k: string): unknown => {
    if (k in o) return o[k];
    const hit = Object.keys(o).find((x) => x.toUpperCase() === k.toUpperCase());
    return hit === undefined ? undefined : o[hit];
  };
  const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const out: PriceFetchResult = { quotes: [], missing: [], invalid: [] };
  let matched = 0;
  for (const w of wanted) {
    const node = obj(get(root, w.ticker));
    if (!node) {
      out.missing.push(w);
      continue;
    }
    matched++;
    const leafRaw = obj(get(node, w.market)) ?? (get(node, 'u') !== undefined ? node : null);
    const raw = leafRaw ? get(leafRaw, 'u') : undefined;
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    const f = leafRaw ? get(leafRaw, 'f') : undefined;
    const date = typeof f === 'string' && /^\d{4}-\d{2}-\d{2}/.test(f) ? f.slice(0, 10) : null;
    if (!Number.isFinite(num) || num <= 0 || !date) {
      out.invalid.push(w);
      continue;
    }
    out.quotes.push({ ticker: w.ticker, market: w.market, price: new Prisma.Decimal(String(raw)).toDecimalPlaces(6), date });
  }
  // Ninguna clave pedida y el cuerpo trae llaves: no es la forma conocida.
  if (!matched && Object.keys(root).length) throw new PriceProviderError('SHAPE', shapeOf(body, secret));
  return out;
}

/** Elige el proveedor por configuración (env). Sin configuración: manual. */
export function providerFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl?: FetchLike): PriceProvider {
  if (requestedProvider(env) === 'databursatil') {
    const token = (env.PRICE_PROVIDER_TOKEN ?? '').trim();
    if (token) return new DataBursatilProvider(token, fetchImpl);
  }
  return new ManualPriceProvider();
}

const requestedProvider = (env: NodeJS.ProcessEnv) => (env.PRICE_PROVIDER ?? 'manual').trim().toLowerCase() || 'manual';

/** Línea de log de arranque: proveedor pedido y si hay token. NUNCA el valor. */
export function providerEnvSummary(env: NodeJS.ProcessEnv = process.env): string {
  const token = (env.PRICE_PROVIDER_TOKEN ?? '').trim() ? 'token presente' : 'token ausente';
  const active = providerFromEnv(env).active ? 'activo' : 'solo manual';
  return `[Precios] proveedor ${requestedProvider(env)}, ${token} (${active})`;
}

@Injectable()
export class PriceProviderRegistry {
  private readonly provider: PriceProvider = providerFromEnv();

  constructor(private readonly prisma: PrismaService) {}

  get(): PriceProvider {
    return this.provider;
  }

  async status(): Promise<PriceProviderStatus> {
    const last = this.provider.active ? await this.prisma.priceSyncRun.findFirst({ where: { provider: this.provider.id }, orderBy: { startedAt: 'desc' } }) : null;
    return {
      id: this.provider.id,
      active: this.provider.active,
      last_run: last ? { started_at: last.startedAt.toISOString(), status: last.status as 'ok', fetched: last.fetched } : null,
    };
  }
}
