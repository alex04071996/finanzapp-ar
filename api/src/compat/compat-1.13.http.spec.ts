import { randomBytes, randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { civilToday } from '../common/timezone';
import { dateStr } from '../common/serialize';

const civilTodayStr = () => dateStr(civilToday(new Date()))!;

// ─────────────────────────────────────────────────────────────────────────
// Fase U-1 — compatibilidad HTTP del APK 1.13.0 (y la web) a través del
// upgrade NestJS 10→12 / Express 4→5 / bcrypt 5→6 / Node 20→24.
//
// Pega a la API de DESARROLLO en marcha (mismo contenedor) con un usuario
// desechable `zz_compat_*` (contraseña aleatoria creada aquí; nunca la real).
// Guarda las respuestas NORMALIZADAS (sin ids, fechas, tokens ni ETag) en el
// snapshot: se capturó con v1.18.0 (Nest 10) y cada salto debe reproducirlas.
// Lo que depende del día (paquete, calendario de avisos) se compara por FORMA.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const BASE = process.env.COMPAT_BASE_URL ?? 'http://localhost:3000';
const PREFIX = 'zz_compat_';
const ORIGIN_OK = (process.env.CORS_ORIGINS ?? '').split(',')[0]?.trim() || process.env.APP_URL || 'http://localhost:8082';

// IP por escenario (trust proxy 1): el throttler en memoria no cruza corridas.
const ip = () => `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/g;
const REFRESH = /refresh_token=[^;]+/g;
const DATE = /\b\d{4}-\d{2}-\d{2}\b/g;

function scrub(s: string): string {
  return s.replace(JWT, '<jwt>').replace(ISO, '<iso>').replace(UUID, '<uuid>').replace(REFRESH, 'refresh_token=<token>').replace(DATE, '<date>')
    .replace(/Expires=([^;]+)/g, (_m, d: string) => (d.includes('1970') ? `Expires=${d}` : 'Expires=<future>'));
}
function norm(v: unknown): unknown {
  if (typeof v === 'string') return scrub(v);
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, /(token|cursor)$/.test(k) && typeof x === 'string' ? `<${k}>` : norm(x)]),
    );
  }
  return v;
}
/**
 * Fase 10b-1: `brokers.provider.last_run` depende de si la instancia ya corrió el job
 * de precios (global, no del usuario): se fija para que la forma no dependa de eso.
 */
function stableBundle(v: unknown): unknown {
  const b = v as { brokers?: { provider?: { last_run?: unknown } } } | null;
  if (b?.brokers?.provider) b.brokers.provider.last_run = null;
  return v;
}
/** Forma: claves y tipos (sin valores) — para lo que depende de la fecha. */
function shape(v: unknown): unknown {
  if (v === null) return 'null';
  if (Array.isArray(v)) {
    const shapes = [...new Set(v.map((x) => JSON.stringify(shape(x))))].sort();
    return shapes.length ? { '[]': shapes.map((x) => JSON.parse(x)) } : '[]';
  }
  if (typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, shape((v as Record<string, unknown>)[k])]));
  return typeof v;
}

const KEEP_HEADERS = [
  'content-type',
  'cache-control',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'vary',
  'idempotent-replayed',
  'retry-after',
  'x-powered-by',
  'x-content-type-options',
  'x-frame-options',
  'x-dns-prefetch-control',
  'x-download-options',
  'x-permitted-cross-domain-policies',
  'x-xss-protection',
  'referrer-policy',
  'strict-transport-security',
  'content-security-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
  'origin-agent-cluster',
];

interface Rec {
  status: number;
  headers: Record<string, string>;
  setCookie?: string[];
  etag?: boolean;
  body?: unknown;
}

async function call(
  method: string,
  path: string,
  o: { body?: unknown; token?: string; headers?: Record<string, string>; cookie?: string; raw?: string } = {},
): Promise<{ rec: Rec; json: unknown; res: Response }> {
  const headers: Record<string, string> = { 'X-Forwarded-For': ip(), ...(o.headers ?? {}) };
  if (o.body !== undefined || o.raw !== undefined) headers['Content-Type'] = 'application/json';
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (o.cookie) headers.Cookie = o.cookie;
  const res = await fetch(BASE + path, { method, headers, body: o.raw ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined) });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  const h: Record<string, string> = {};
  for (const k of KEEP_HEADERS) {
    const v = res.headers.get(k);
    if (v !== null) h[k] = scrub(v);
  }
  const setCookie = res.headers.getSetCookie().map(scrub);
  return { rec: { status: res.status, headers: h, ...(setCookie.length ? { setCookie } : {}), etag: res.headers.has('etag') }, json, res };
}

(RUN ? describe : describe.skip)('Fase U-1 — compatibilidad HTTP (APK 1.13.0 y web)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const password = randomBytes(18).toString('base64url');
  const username = `${PREFIX}${Date.now()}`;
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username, passwordHash: await bcrypt.hash(password, 12) } })).id;
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('salud, CORS, 404 y cabeceras de seguridad', async () => {
    const health = await call('GET', '/api/health');
    const pre = await call('OPTIONS', '/api/auth/login', {
      headers: { Origin: ORIGIN_OK, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization' },
    });
    const bad = await call('OPTIONS', '/api/auth/login', { headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' } });
    const missing = await call('GET', '/api/no-existe');
    const unauth = await call('GET', '/api/sync/bundle');
    expect({
      health: { ...health.rec, body: { status: (health.json as { status: string }).status } },
      preflight: pre.rec,
      preflightBadOrigin: bad.rec,
      notFound: { ...missing.rec, body: norm(missing.json) },
      unauthorized: { ...unauth.rec, body: norm(unauth.json) },
    }).toMatchSnapshot();
  });

  it('login móvil y web, refresh (cuerpo y cookie), logout y throttling', async () => {
    const device = randomUUID();
    const mob = await call('POST', '/api/auth/login', { body: { username, password, device_type: 'mobile', device_id: device } });
    const tokens = mob.json as { refresh_token: string; access_token: string };
    const refreshMob = await call('POST', '/api/auth/refresh', { body: { refresh_token: tokens.refresh_token, rotate: true } });
    const refreshMobNoRotate = await call('POST', '/api/auth/refresh', { body: { refresh_token: (refreshMob.json as { refresh_token: string }).refresh_token } });
    const web = await call('POST', '/api/auth/login', { body: { username, password, device_type: 'web' }, headers: { Origin: ORIGIN_OK } });
    const cookie = web.res.headers.getSetCookie()[0]!.split(';')[0]!;
    const refreshWeb = await call('POST', '/api/auth/refresh', { body: {}, cookie });
    const webAccess = (refreshWeb.json as { access_token: string }).access_token;
    const logout = await call('POST', '/api/auth/logout', { token: webAccess });
    const badLogin = await call('POST', '/api/auth/login', { body: { username, password: 'x', device_type: 'mobile' } });
    const invalid = await call('POST', '/api/auth/login', { body: { username } });
    // Throttler: 5/min por IP en login → el 6.º es 429. Cuenta INEXISTENTE a propósito (no
    // la `username` real): así se prueba solo el throttle por IP, sin que el nuevo backoff
    // por cuenta (Fase 13-2, N-1) se mezcle — ese backoff ya tiene sus propias pruebas
    // deterministas (login-backoff.db.spec.ts, auth.service.spec.ts). "Credenciales inválidas"
    // es el mismo mensaje que una contraseña incorrecta (ver badLogin arriba), así que la forma
    // capturada en el snapshot no cambia.
    const sameIp = ip();
    const throttleTarget = `${PREFIX}throttle_${Date.now()}`;
    const statuses: number[] = [];
    let last: Rec | null = null;
    for (let i = 0; i < 6; i++) {
      const r = await call('POST', '/api/auth/login', { body: { username: throttleTarget, password: 'x', device_type: 'mobile' }, headers: { 'X-Forwarded-For': sameIp } });
      statuses.push(r.rec.status);
      last = { ...r.rec, body: norm(r.json) };
    }
    expect({
      loginMobile: { ...mob.rec, body: norm(mob.json) },
      refreshMobile: { ...refreshMob.rec, body: norm(refreshMob.json) },
      refreshMobileNoRotate: { ...refreshMobNoRotate.rec, body: norm(refreshMobNoRotate.json) },
      loginWeb: { ...web.rec, body: norm(web.json) },
      refreshWeb: { ...refreshWeb.rec, body: norm(refreshWeb.json) },
      logoutWeb: { ...logout.rec, body: norm(logout.json) },
      badPassword: { ...badLogin.rec, body: norm(badLogin.json) },
      validation: { ...invalid.rec, body: norm(invalid.json) },
      throttle: { statuses, last },
    }).toMatchSnapshot();
  });

  it('cola sin conexión (Idempotency-Key), paquete con ETag, avisos y errores del cliente', async () => {
    // El `badLogin` del test anterior (contraseña incorrecta, misma `username`) deja un fallo
    // registrado para el backoff por cuenta (N-1): sin este reset, este login CORRECTO caería
    // en la espera de 2s del backoff (falla con 429) por correr pegado al anterior, sin esperar
    // de verdad — el mismo patrón de reset ya usado en setup.service.spec.ts.
    await prisma.user.update({ where: { id: userId }, data: { failedLoginCount: 0, failedLoginAt: null } });
    const login = await call('POST', '/api/auth/login', { body: { username, password, device_type: 'mobile', device_id: randomUUID() } });
    const token = (login.json as { access_token: string }).access_token;
    const acc = await call('POST', '/api/debit/accounts', { token, body: { name: 'Compat', type: 'cash', initial_balance: 1000 } });
    const accountId = (acc.json as { id: string }).id;
    const key = randomUUID();
    const expense = { account_id: accountId, type: 'expense', amount: 12.5, description: 'compat', transaction_date: civilTodayStr(), category: 'SUPERMERCADO' }; // hoy: misma forma del paquete en cualquier fecha
    const first = await call('POST', '/api/debit/transactions', { token, body: expense, headers: { 'Idempotency-Key': key } });
    const replay = await call('POST', '/api/debit/transactions', { token, body: expense, headers: { 'Idempotency-Key': key } });
    const mismatch = await call('POST', '/api/debit/transactions', { token, body: { ...expense, amount: 13 }, headers: { 'Idempotency-Key': key } });
    const badKey = await call('POST', '/api/debit/transactions', { token, body: expense, headers: { 'Idempotency-Key': 'no-uuid' } });
    const tooMuch = await call('POST', '/api/debit/transactions', { token, body: { ...expense, amount: 999999 }, headers: { 'Idempotency-Key': randomUUID() } });

    const bundle = await call('GET', '/api/sync/bundle', { token });
    const etag = bundle.res.headers.get('etag')!;
    const notModified = await call('GET', '/api/sync/bundle', { token, headers: { 'If-None-Match': etag } });
    const weak = await call('GET', '/api/sync/bundle', { token, headers: { 'If-None-Match': `W/${etag}` } });
    const schedule = await call('GET', '/api/notifications/schedule?days=60', { token });
    const errors = await call('POST', '/api/client-errors', {
      token,
      body: {
        errors: [
          { client_id: randomUUID(), occurred_at: '2026-11-20T10:00:00.000Z', message: 'compat', stack: null, component_stack: null, screen: '/compat', app_version: '1.13.0', platform: 'android', fatal: false, source: 'test' },
        ],
      },
    });
    const movements = await call('GET', '/api/movements?kind=expense&kind=income&limit=5', { token });
    const movementsCsv = await call('GET', '/api/movements?kind=expense,income&limit=5', { token });

    expect({
      first: { ...first.rec, body: norm(first.json) },
      replay: { ...replay.rec, body: norm(replay.json) },
      mismatch: { ...mismatch.rec, body: norm(mismatch.json) },
      badKey: { ...badKey.rec, body: norm(badKey.json) },
      insufficient: { ...tooMuch.rec, body: norm(tooMuch.json) },
      bundle: { ...bundle.rec, body: shape(stableBundle(bundle.json)) },
      bundle304: notModified.rec,
      bundleWeak304: weak.rec,
      schedule: { ...schedule.rec, body: shape(schedule.json) },
      clientErrors: { ...errors.rec, body: norm(errors.json) },
      movementsRepeated: { ...movements.rec, body: norm(movements.json) },
      movementsCsv: { ...movementsCsv.rec, body: norm(movementsCsv.json) },
    }).toMatchSnapshot();
    expect(replay.json).toEqual(first.json);
    expect(movementsCsv.json).toEqual(movements.json);
  });
});
