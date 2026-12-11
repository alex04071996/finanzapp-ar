import { useEffect, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiRequestError, errorMessage } from '@/lib/api/errors';
import { cancelReauth, confirmReauth, useReauthOpen } from '@/lib/auth/reauth';
import { useSession } from '@/lib/auth/session';

// Modal "Confirma tu contraseña para continuar" (Fase 3a). Se monta una vez en
// el root; el cliente HTTP lo abre ante un 403 REAUTH_REQUIRED. La pantalla de
// debajo NO se desmonta: al confirmar, la petición original se reintenta y la
// operación termina sola; al cancelar, falla con un mensaje claro y el
// formulario conserva lo escrito.
export function ReauthDialog() {
  const open = useReauthOpen();
  const { user } = useSession();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordId = useId();
  const errorId = useId();

  useEffect(() => {
    if (!open) {
      setPassword('');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await confirmReauth(password);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'INVALID_PASSWORD') {
        setError('Contraseña incorrecta. Inténtalo de nuevo.');
      } else if (err instanceof ApiRequestError && err.status === 429) {
        setError('Demasiados intentos. Espera un minuto e inténtalo de nuevo.');
      } else {
        setError(errorMessage(err));
      }
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancelReauth();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Confirma tu contraseña para continuar</DialogTitle>
            <DialogDescription>
              Por seguridad, después de un tiempo sin actividad pedimos tu contraseña antes de
              guardar cambios.
            </DialogDescription>
          </DialogHeader>
          {/* Para gestores de contraseñas: identifica la cuenta. */}
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={user?.username ?? ''}
            readOnly
            hidden
          />
          <div className="grid gap-2">
            <Label htmlFor={passwordId}>Contraseña</Label>
            <Input
              id={passwordId}
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
            {error && (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" onClick={() => cancelReauth()}>
              Cancelar
            </Button>
            <Button type="submit" size="lg" disabled={!password || busy}>
              {busy ? 'Confirmando…' : 'Confirmar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
