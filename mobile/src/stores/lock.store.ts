import { create } from 'zustand';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { LOCK_ENABLED_KEY } from '@/constants/config';

// ─────────────────────────────────────────────────────────────────────────
// Fase 5 — bloqueo de la app con la autenticación del TELÉFONO (cliente; la
// sesión del servidor no cambia). Huella con respaldo del PIN/patrón del
// teléfono (disableDeviceFallback: false → BIOMETRIC | DEVICE_CREDENTIAL en
// expo-local-authentication 56); sin PIN propio de la app.
//  - Se bloquea al abrir y al volver tras ≥ 15 min en segundo plano.
//  - Teléfono sin bloqueo de pantalla (SecurityLevel.NONE): no se bloquea y
//    Ajustes lo avisa.
//  - Interruptor en Ajustes (activado por defecto); desactivarlo pide autenticar.
// ─────────────────────────────────────────────────────────────────────────

export const RELOCK_AFTER_MS = 15 * 60 * 1000;

interface LockState {
  loaded: boolean;
  enabled: boolean;
  level: LocalAuthentication.SecurityLevel;
  locked: boolean;
  authenticating: boolean;
  backgroundSince: number | null;
  load: () => Promise<void>;
  unlock: () => Promise<boolean>;
  setEnabled: (enabled: boolean) => Promise<boolean>;
  onBackground: () => void;
  onForeground: () => void;
  markUnlocked: () => void; // tras iniciar sesión con contraseña no se pide huella
}

export const deviceIsSecure = (level: LocalAuthentication.SecurityLevel) =>
  level !== LocalAuthentication.SecurityLevel.NONE;

async function authenticate(promptMessage: string): Promise<boolean> {
  const res = await LocalAuthentication.authenticateAsync({
    promptMessage,
    promptSubtitle: 'Usa tu huella o el bloqueo del teléfono',
    disableDeviceFallback: false,
  });
  return res.success;
}

export const useLockStore = create<LockState>((set, get) => ({
  loaded: false,
  enabled: true,
  level: LocalAuthentication.SecurityLevel.NONE,
  locked: false,
  authenticating: false,
  backgroundSince: null,

  async load() {
    const stored = await SecureStore.getItemAsync(LOCK_ENABLED_KEY);
    const enabled = stored !== '0'; // activado por defecto
    let level = LocalAuthentication.SecurityLevel.NONE;
    try {
      level = await LocalAuthentication.getEnrolledLevelAsync();
    } catch {
      /* sin módulo nativo: no se bloquea */
    }
    set({ loaded: true, enabled, level, locked: enabled && deviceIsSecure(level) });
  },

  async unlock() {
    if (get().authenticating) return false;
    set({ authenticating: true });
    try {
      const ok = await authenticate('Desbloquea FinanzApp');
      if (ok) set({ locked: false, backgroundSince: null });
      return ok;
    } finally {
      set({ authenticating: false });
    }
  },

  async setEnabled(enabled) {
    if (!enabled) {
      // Desactivar exige demostrar que eres el dueño del teléfono.
      set({ authenticating: true });
      try {
        if (!(await authenticate('Confirma para desactivar el bloqueo'))) return false;
      } finally {
        set({ authenticating: false });
      }
    }
    await SecureStore.setItemAsync(LOCK_ENABLED_KEY, enabled ? '1' : '0');
    set({ enabled });
    return true;
  },

  onBackground() {
    // El propio diálogo de autenticación puede mandar la app a segundo plano un
    // instante: no cuenta.
    if (get().authenticating) return;
    set({ backgroundSince: Date.now() });
  },

  onForeground() {
    // Por si el usuario configuró (o quitó) el bloqueo del teléfono entretanto.
    void LocalAuthentication.getEnrolledLevelAsync()
      .then((level) => set({ level }))
      .catch(() => {});
    const { backgroundSince, enabled, level } = get();
    if (backgroundSince !== null && enabled && deviceIsSecure(level) && Date.now() - backgroundSince >= RELOCK_AFTER_MS) {
      set({ locked: true });
    }
    set({ backgroundSince: null });
  },

  markUnlocked() {
    set({ locked: false });
  },
}));
