// Fase 3d: hasta v1.5.0 este mismo origen servía Expo web, que guardaba su
// refresh token (y su tema) en localStorage. Esas sesiones se revocaron al
// publicar la web nueva; aquí se borran los restos del navegador. La web nueva
// solo guarda `fz-theme` (el token vive en memoria + cookie HttpOnly).
export const LEGACY_EXPO_KEYS = ['finanzapp_refresh_token', 'finanzapp_theme'] as const;

export function cleanLegacyStorage(storage: Pick<Storage, 'removeItem'> | undefined = globalThis.localStorage): void {
  for (const key of LEGACY_EXPO_KEYS) {
    try {
      storage?.removeItem(key);
    } catch {
      /* almacenamiento no disponible */
    }
  }
}
