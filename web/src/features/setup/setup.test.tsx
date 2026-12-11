import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/lib/api/client';
import { SetupForm, validateSetup } from './SetupForm';

// Fase 13-1 — instalación: token del log + administrador con contraseña ≥ 12.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('instalación', () => {
  it('valida token, usuario y contraseña antes de enviar', () => {
    const ok = { token: 't', username: 'ana', password: 'Mi-clave-muy-larga', confirm: 'Mi-clave-muy-larga' };
    expect(validateSetup(ok)).toBeNull();
    expect(validateSetup({ ...ok, token: ' ' })).toMatch(/token/);
    expect(validateSetup({ ...ok, username: 'a b' })).toMatch(/usuario/);
    expect(validateSetup({ ...ok, password: 'corta', confirm: 'corta' })).toMatch(/12/);
    expect(validateSetup({ ...ok, confirm: 'otra' })).toMatch(/no coinciden/);
  });

  it('token incorrecto → mensaje; correcto → crea el administrador y avisa', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    let attempt = 0;
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return ++attempt === 1
        ? json(403, { statusCode: 403, code: 'SETUP_TOKEN_INVALID', message: 'x', error: 'Forbidden' })
        : json(201, { username: 'ana' });
    }));
    configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
    const done = vi.fn();
    render(<SetupForm onDone={done} />);
    await user.type(screen.getByLabelText('Token de instalación'), 'tok-mal');
    await user.type(screen.getByLabelText('Usuario'), 'ana');
    await user.type(screen.getByLabelText(/^Contraseña/), 'Mi-clave-muy-larga');
    await user.type(screen.getByLabelText('Confirma la contraseña'), 'Mi-clave-muy-larga');
    await user.click(screen.getByRole('button', { name: 'Crear administrador' }));
    expect(await screen.findByText(/Token de instalación incorrecto/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Crear administrador' }));
    await waitFor(() => expect(done).toHaveBeenCalledWith('ana'));
    expect(bodies[1]).toEqual({ token: 'tok-mal', username: 'ana', password: 'Mi-clave-muy-larga', full_name: null });
  });
});
