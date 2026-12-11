import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { apiRequest, configureClient, setAccessToken } from './client';
import { ApiRequestError, ReauthCancelledError, SessionExpiredError } from './errors';

// Prueba del interceptor de la web (Fase 3a): renovación única ante 401,
// confirmación de contraseña ante 403 REAUTH_REQUIRED con reintento, y que el
// 401 INVALID_PASSWORD NO dispare la renovación.

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function auth(init: RequestInit): string | undefined {
  return (init.headers as Record<string, string>).Authorization;
}

let fetchMock: Mock<(url: string, init: RequestInit) => Promise<Response>>;
let onSessionExpired: Mock<() => void>;
let requestReauth: Mock<() => Promise<boolean>>;

function useFetch(handler: Handler) {
  fetchMock = vi.fn((url: string, init: RequestInit) => Promise.resolve(handler(url, init)));
  vi.stubGlobal('fetch', fetchMock);
}

function calls(path: string) {
  return fetchMock.mock.calls.filter(([url]) => url === path);
}

beforeEach(() => {
  vi.unstubAllGlobals();
  setAccessToken('viejo');
  onSessionExpired = vi.fn<() => void>();
  requestReauth = vi.fn<() => Promise<boolean>>(() => Promise.resolve(true));
  configureClient({ onSessionExpired, requestReauth });
});

describe('cliente HTTP — renovación del access token', () => {
  it('401 concurrentes → UNA sola renovación; todas se reintentan con el token nuevo', async () => {
    useFetch((url, init) => {
      if (url === '/api/auth/refresh') return json(200, { access_token: 'nuevo', expires_in: 60 });
      return auth(init) === 'Bearer nuevo' ? json(200, { url }) : json(401, { message: 'Unauthorized' });
    });

    const results = await Promise.all([
      apiRequest<{ url: string }>('/api/a'),
      apiRequest<{ url: string }>('/api/b'),
      apiRequest<{ url: string }>('/api/c'),
    ]);

    expect(results.map((r) => r.url)).toEqual(['/api/a', '/api/b', '/api/c']);
    expect(calls('/api/auth/refresh')).toHaveLength(1);
    // El refresh no lleva token: va con la cookie HttpOnly (same-origin).
    const [, refreshInit] = calls('/api/auth/refresh')[0]!;
    expect(auth(refreshInit)).toBeUndefined();
    expect(refreshInit.credentials).toBe('same-origin');
  });

  it('si la renovación falla → sesión limpia y SessionExpiredError', async () => {
    useFetch((url) =>
      url === '/api/auth/refresh' ? json(401, { message: 'Sesión inválida' }) : json(401, {}),
    );
    await expect(apiRequest('/api/x')).rejects.toBeInstanceOf(SessionExpiredError);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('401 INVALID_PASSWORD (POST /auth/reauth) NO dispara la renovación', async () => {
    useFetch(() => json(401, { statusCode: 401, code: 'INVALID_PASSWORD', message: 'Contraseña incorrecta' }));
    const err = await apiRequest('/api/auth/reauth', { method: 'POST', body: { password: 'x' } }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiRequestError);
    expect((err as ApiRequestError).code).toBe('INVALID_PASSWORD');
    expect(calls('/api/auth/refresh')).toHaveLength(0);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('auth:false (login) no adjunta token ni renueva ante 401', async () => {
    useFetch(() => json(401, { message: 'Credenciales inválidas' }));
    await expect(apiRequest('/api/auth/login', { method: 'POST', body: {}, auth: false })).rejects.toBeInstanceOf(
      ApiRequestError,
    );
    expect(auth(fetchMock.mock.calls[0]![1])).toBeUndefined();
    expect(calls('/api/auth/refresh')).toHaveLength(0);
  });
});

describe('cliente HTTP — confirmación de contraseña (REAUTH_REQUIRED)', () => {
  const reauthRequired = () =>
    json(403, { statusCode: 403, code: 'REAUTH_REQUIRED', message: 'Confirma tu contraseña para continuar' });

  it('403 → abre el modal; al confirmar REINTENTA la petición original y termina sola', async () => {
    let unlocked = false;
    requestReauth.mockImplementation(async () => {
      unlocked = true;
      return true;
    });
    useFetch((_url, init) =>
      unlocked ? json(200, { saved: JSON.parse(init.body as string) }) : reauthRequired(),
    );

    const res = await apiRequest<{ saved: unknown }>('/api/config', {
      method: 'PATCH',
      body: { reauth_timeout_minutes: 15 },
    });

    expect(res.saved).toEqual({ reauth_timeout_minutes: 15 }); // mismo body reenviado
    expect(requestReauth).toHaveBeenCalledTimes(1);
    expect(calls('/api/config')).toHaveLength(2);
  });

  it('varias mutaciones bloqueadas comparten UN solo modal', async () => {
    let unlocked = false;
    let resolveModal!: (v: boolean) => void;
    requestReauth.mockImplementation(
      () =>
        new Promise<boolean>((r) => {
          resolveModal = (v) => {
            unlocked = v;
            r(v);
          };
        }),
    );
    useFetch((url) => (unlocked ? json(200, { url }) : reauthRequired()));

    const p = Promise.all([
      apiRequest('/api/one', { method: 'POST', body: {} }),
      apiRequest('/api/two', { method: 'DELETE' }),
    ]);
    await vi.waitFor(() => expect(requestReauth).toHaveBeenCalled());
    resolveModal(true);
    await expect(p).resolves.toHaveLength(2);
    expect(requestReauth).toHaveBeenCalledTimes(1);
  });

  it('cancelar → la petición falla con ReauthCancelledError (sin reintento)', async () => {
    requestReauth.mockResolvedValue(false);
    useFetch(() => reauthRequired());
    await expect(apiRequest('/api/config', { method: 'PATCH', body: {} })).rejects.toBeInstanceOf(
      ReauthCancelledError,
    );
    expect(calls('/api/config')).toHaveLength(1);
  });

  it('si tras confirmar el servidor vuelve a pedir reauth, no entra en bucle', async () => {
    useFetch(() => reauthRequired());
    const err = await apiRequest('/api/config', { method: 'PATCH', body: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect((err as ApiRequestError).code).toBe('REAUTH_REQUIRED');
    expect(requestReauth).toHaveBeenCalledTimes(1);
  });
});

describe('cliente HTTP — cabeceras', () => {
  it('X-Background: 1 solo en peticiones automáticas', async () => {
    useFetch(() => json(200, {}));
    await apiRequest('/api/notifications', { background: true });
    await apiRequest('/api/summary');
    const [bg, fg] = fetchMock.mock.calls.map(([, init]) => init.headers as Record<string, string>);
    expect(bg!['X-Background']).toBe('1');
    expect(fg!['X-Background']).toBeUndefined();
    expect(fg!.Authorization).toBe('Bearer viejo');
  });
});
