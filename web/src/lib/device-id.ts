// Fase 4: identificador estable de ESTE navegador, enviado en el login. Un login
// nuevo desde el mismo navegador reemplaza su sesión anterior (no se acumulan).
// No es un secreto: solo agrupa sesiones; la sesión sigue en la cookie HttpOnly.
export const DEVICE_ID_KEY = 'fz-device-id';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getDeviceId(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage): string | undefined {
  try {
    const current = storage?.getItem(DEVICE_ID_KEY);
    if (current && UUID_RE.test(current)) return current;
    const id = crypto.randomUUID();
    storage?.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return undefined; // sin almacenamiento: login sin device_id (como antes)
  }
}
