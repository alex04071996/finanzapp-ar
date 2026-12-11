import * as SecureStore from 'expo-secure-store';
import { DEVICE_ID_KEY } from '@/constants/config';
import { uuidv4 } from './uuid';

// Fase 4: identificador estable de ESTE teléfono (se genera una vez y se guarda en
// SecureStore). Se envía en el login: un login nuevo desde el mismo dispositivo
// REEMPLAZA su sesión anterior en el servidor (no se acumulan). No es un secreto.
let cached: string | null = null;

export async function getDeviceId(): Promise<string> {
  if (cached) return cached;
  const stored = await SecureStore.getItemAsync(DEVICE_ID_KEY);
  if (stored) return (cached = stored);
  const id = uuidv4();
  await SecureStore.setItemAsync(DEVICE_ID_KEY, id);
  return (cached = id);
}
