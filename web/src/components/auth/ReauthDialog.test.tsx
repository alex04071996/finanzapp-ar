import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, configureClient, setAccessToken } from '@/lib/api/client';
import { ReauthCancelledError } from '@/lib/api/errors';
import { requestReauth } from '@/lib/auth/reauth';
import { ReauthDialog } from './ReauthDialog';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ReauthDialog', () => {
  it('contraseña incorrecta: muestra el error y sigue abierto; correcta: cierra y confirma', async () => {
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      const { password } = JSON.parse(init.body as string) as { password: string };
      return Promise.resolve(
        password === 'buena'
          ? json(200, { reauthenticated: true })
          : json(401, { statusCode: 401, code: 'INVALID_PASSWORD', message: 'Contraseña incorrecta' }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<ReauthDialog />);

    let pending!: Promise<boolean>;
    act(() => {
      pending = requestReauth();
    });
    const dialog = await screen.findByRole('dialog', { name: 'Confirma tu contraseña para continuar' });
    expect(dialog).toBeTruthy();

    const input = screen.getByLabelText('Contraseña');
    await user.type(input, 'mala');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Contraseña incorrecta');
    expect(screen.queryByRole('dialog')).not.toBeNull();
    // INVALID_PASSWORD no dispara la renovación del token.
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/refresh')).toBe(false);

    await user.clear(input);
    await user.type(input, 'buena');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    await expect(pending).resolves.toBe(true);
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Cancelar resuelve false y cierra el modal', async () => {
    const user = userEvent.setup();
    render(<ReauthDialog />);
    let pending!: Promise<boolean>;
    act(() => {
      pending = requestReauth();
    });
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await expect(pending).resolves.toBe(false);
  });
});

// Integración cliente HTTP + modal: guardar tras inactividad → 403 → modal →
// contraseña → la petición ORIGINAL se reintenta y la operación termina sola.
describe('flujo completo de confirmación (cliente + modal)', () => {
  function server() {
    let unlocked = false;
    const fetchMock = vi.fn((url: string, init: RequestInit) => {
      if (url === '/api/auth/reauth') {
        const { password } = JSON.parse(init.body as string) as { password: string };
        if (password !== 'buena') {
          return Promise.resolve(json(401, { statusCode: 401, code: 'INVALID_PASSWORD', message: 'x' }));
        }
        unlocked = true;
        return Promise.resolve(json(200, { reauthenticated: true }));
      }
      return Promise.resolve(
        unlocked
          ? json(200, { reauth_timeout_minutes: 15 })
          : json(403, { statusCode: 403, code: 'REAUTH_REQUIRED', message: 'Confirma tu contraseña' }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('t');
    configureClient({ onSessionExpired: vi.fn(), requestReauth });
    return fetchMock;
  }

  it('confirmar → la operación original se completa', async () => {
    const fetchMock = server();
    const user = userEvent.setup();
    render(<ReauthDialog />);

    const save = apiRequest<{ reauth_timeout_minutes: number }>('/api/config', {
      method: 'PATCH',
      body: { reauth_timeout_minutes: 15 },
    });
    await user.type(await screen.findByLabelText('Contraseña'), 'buena');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await expect(save).resolves.toEqual({ reauth_timeout_minutes: 15 });
    const patches = fetchMock.mock.calls.filter(([url]) => url === '/api/config');
    expect(patches).toHaveLength(2); // original bloqueada + reintento
    expect(patches[1]![1].body).toBe(JSON.stringify({ reauth_timeout_minutes: 15 }));
  });

  it('cancelar → la operación falla con un mensaje claro', async () => {
    server();
    const user = userEvent.setup();
    render(<ReauthDialog />);
    const save = apiRequest('/api/config', { method: 'PATCH', body: {} });
    const outcome = save.catch((e: unknown) => e);
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    const err = await outcome;
    expect(err).toBeInstanceOf(ReauthCancelledError);
    expect((err as Error).message).toMatch(/confirma tu contraseña/i);
  });
});
