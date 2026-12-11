import { Alert } from 'react-native';
import type { useRouter } from 'expo-router';
import { syncNow } from '@/offline/runtime';
import { LogoutBlockedError } from '@/stores/auth.store';

// Fase 6-3 — cerrar sesión con pendientes: aviso con salida explícita (ver la
// lista para sincronizar o descartar, o sincronizar ya). Devuelve true si el
// error era el bloqueo (ya mostrado).
export function handleLogoutBlocked(e: unknown, router: ReturnType<typeof useRouter>): boolean {
  if (!(e instanceof LogoutBlockedError)) return false;
  Alert.alert('No puedes cerrar sesión todavía', e.message, [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Sincronizar', onPress: () => void syncNow({ force: true }) },
    { text: 'Ver pendientes', onPress: () => router.push('/settings/pending') },
  ]);
  return true;
}
