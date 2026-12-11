import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { useId, useState, type FormEvent } from 'react';
import { Logo } from '@/components/layout/Logo';
import { ThemeToggle } from '@/components/layout/ThemeToggle';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiRequestError, errorMessage } from '@/lib/api/errors';
import { ensureSession, getSession, login } from '@/lib/auth/session';
import { setupApi } from '@/lib/api/endpoints';
import { SetupForm } from '@/features/setup/SetupForm';

// Solo redirecciones internas (evita open redirect: //dominio, http://…).
function safeRedirect(target: unknown): string {
  return typeof target === 'string' && target.startsWith('/') && !target.startsWith('//')
    ? target
    : '/';
}

export const Route = createFileRoute('/login')({
  // reason=credentials: se cambió usuario/correo/contraseña (Fase 3c-4) y el
  // servidor cerró todas las sesiones.
  validateSearch: (search: Record<string, unknown>): { redirect?: string; reason?: 'credentials' } => ({
    ...(typeof search.redirect === 'string' ? { redirect: search.redirect } : {}),
    ...(search.reason === 'credentials' ? { reason: 'credentials' as const } : {}),
  }),
  beforeLoad: async ({ search }) => {
    await ensureSession();
    if (getSession().status === 'authenticated') {
      throw redirect({ href: safeRedirect(search.redirect) });
    }
  },
  // Fase 13-1: sin usuarios en la instancia → formulario de instalación en lugar del login.
  loader: async () => ({ setupRequired: await setupApi.status().then((r) => r.required, () => false) }),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const { redirect: target, reason } = Route.useSearch();
  const userId = useId();
  const passId = useId();
  const errorId = useId();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [setupRequired, setSetupRequired] = useState(Route.useLoaderData().setupRequired);
  const [installed, setInstalled] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
      await navigate({ href: safeRedirect(target), replace: true });
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setError('Usuario o contraseña incorrectos.');
      } else if (err instanceof ApiRequestError && err.status === 429) {
        setError('Demasiados intentos. Espera un minuto e inténtalo de nuevo.');
      } else {
        setError(errorMessage(err));
      }
      setBusy(false);
    }
  }

  return (
    <main id="contenido" className="relative grid flex-1 place-items-center bg-background px-4 py-10">
      <div className="absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Logo />
        </div>
        <Card>
          <CardContent>
            {setupRequired ? (
              <SetupForm
                onDone={(u) => {
                  setUsername(u);
                  setInstalled(true);
                  setSetupRequired(false);
                }}
              />
            ) : (
            <>
            <h1 className="mb-1 text-xl font-semibold">Inicia sesión</h1>
            {installed && (
              <p role="status" className="mb-4 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">
                Administrador creado. Inicia sesión con tu contraseña.
              </p>
            )}
            <p className="mb-5 text-sm text-muted-foreground">Usa tu usuario o tu correo.</p>
            {reason === 'credentials' && (
              <p role="status" className="mb-4 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">
                Tus datos de acceso cambiaron y se cerraron todas las sesiones. Entra de nuevo.
              </p>
            )}
            <form onSubmit={onSubmit} className="grid gap-4" noValidate>
              <div className="grid gap-2">
                <Label htmlFor={userId}>Usuario o correo electrónico</Label>
                <Input
                  id={userId}
                  name="username"
                  autoComplete="username"
                  autoFocus
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="h-11 md:h-10"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor={passId}>Contraseña</Label>
                <Input
                  id={passId}
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="h-11 md:h-10"
                />
              </div>
              {error && (
                <p id={errorId} role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <Button type="submit" size="lg" className="h-11 md:h-10" disabled={busy || !username || !password}>
                {busy ? 'Entrando…' : 'Entrar'}
              </Button>
            </form>
            </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
