import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { setupApi } from '@/lib/api/endpoints';
import { ApiRequestError, errorMessage } from '@/lib/api/errors';
import { PASSWORD_MIN } from '@/features/settings/logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-1 — instalación: la instancia no tiene usuarios. Se crea el administrador con el
// token que la API escribió UNA vez en su log al arrancar (evita que alguien más en la red
// tome la instancia). Después, el modo se cierra para siempre y se inicia sesión normal.
// ─────────────────────────────────────────────────────────────────────────

export function validateSetup(s: { token: string; username: string; password: string; confirm: string }): string | null {
  if (!s.token.trim()) return 'Pega el token de instalación del log de la API.';
  if (!/^[A-Za-z0-9-]{3,50}$/.test(s.username.trim())) return 'El usuario debe tener 3-50 caracteres (letras, números o guiones).';
  if (s.password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (s.password !== s.confirm) return 'Las contraseñas no coinciden.';
  return null;
}

export function SetupForm({ onDone }: { onDone: (username: string) => void }) {
  const ids = { token: useId(), user: useId(), name: useId(), pass: useId(), confirm: useId(), error: useId() };
  const [s, setS] = useState({ token: '', username: '', fullName: '', password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof s) => (e: { target: { value: string } }) => setS((p) => ({ ...p, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const invalid = validateSetup(s);
    if (invalid) return setError(invalid);
    setBusy(true);
    setError(null);
    try {
      const r = await setupApi.create({ token: s.token.trim(), username: s.username.trim(), password: s.password, full_name: s.fullName.trim() || null });
      onDone(r.username);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 403) setError('Token de instalación incorrecto. Cópialo del log de la API (se muestra al arrancar).');
      else if (err instanceof ApiRequestError && err.status === 409) onDone(s.username.trim());
      else if (err instanceof ApiRequestError && err.status === 429) setError('Demasiados intentos. Espera unos minutos.');
      else setError(errorMessage(err));
      setBusy(false);
    }
  }

  const field = 'h-11 md:h-10';
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Instalación</h1>
      <p className="mb-5 text-sm text-muted-foreground">
        Esta instancia no tiene usuarios. Crea el administrador con el token que la API escribió en su log al arrancar.
      </p>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate aria-describedby={error ? ids.error : undefined}>
        <div className="grid gap-2">
          <Label htmlFor={ids.token}>Token de instalación</Label>
          <Input id={ids.token} name="setup-token" autoComplete="off" spellCheck={false} value={s.token} onChange={set('token')} className={`${field} font-mono`} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={ids.user}>Usuario</Label>
          <Input id={ids.user} name="username" autoComplete="username" value={s.username} onChange={set('username')} className={field} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={ids.name}>Nombre (opcional)</Label>
          <Input id={ids.name} name="name" autoComplete="name" value={s.fullName} onChange={set('fullName')} className={field} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={ids.pass}>Contraseña (mínimo {PASSWORD_MIN} caracteres)</Label>
          <Input id={ids.pass} name="new-password" type="password" autoComplete="new-password" value={s.password} onChange={set('password')} className={field} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={ids.confirm}>Confirma la contraseña</Label>
          <Input id={ids.confirm} name="confirm-password" type="password" autoComplete="new-password" value={s.confirm} onChange={set('confirm')} className={field} />
        </div>
        {error && (
          <p id={ids.error} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="h-11 md:h-10" aria-disabled={busy || undefined}>
          {busy ? 'Creando…' : 'Crear administrador'}
        </Button>
      </form>
    </>
  );
}
