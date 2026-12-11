import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { checkServer, initOffline, OFFLINE_RECHECK_MS, setAppActive, syncNow, useSyncStore } from './runtime';

// Fase 6-2 — disparos de la sincronización (montado en el área con sesión):
// al abrir, al volver a primer plano, al recuperar red (expo-network solo como
// DISPARO: "en línea" lo decide el health) y, sin conexión, una comprobación del
// servidor cada 30 s mientras la app está en primer plano. El botón
// "Sincronizar" llama a syncNow({ force: true }).
export function useOfflineRuntime(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void initOffline()
      .then(() => {
        if (!cancelled) return syncNow({ force: true });
      })
      .catch((e) => console.warn('[offline] inicio', e));

    const appSub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state === 'active') void syncNow();
    });
    let wasConnected: boolean | null = null;
    const netSub = Network.addNetworkStateListener((st) => {
      const connected = Boolean(st.isConnected) && st.isInternetReachable !== false;
      if (connected && wasConnected === false) void syncNow({ force: true });
      wasConnected = connected;
    });
    return () => {
      cancelled = true;
      appSub.remove();
      netSub.remove();
    };
  }, [enabled]);

  const offline = useSyncStore((s) => s.connection === 'offline');
  useEffect(() => {
    if (!enabled || !offline) return;
    const t = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void checkServer().then((ok) => {
        if (ok) void syncNow({ force: true });
      });
    }, OFFLINE_RECHECK_MS);
    return () => clearInterval(t);
  }, [enabled, offline]);
}
