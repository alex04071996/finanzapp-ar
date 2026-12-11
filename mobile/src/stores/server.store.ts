import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import type { AppEnvironment } from '@finanzapp/contracts';
import { parseEnvironment } from '@/lib/serverEnv';

// Clave en SecureStore para la URL del servidor (solo se usa en nativo; en web
// la URL es relativa y esta pantalla/flujo nunca se activa).
const SERVER_URL_KEY = 'finanzapp_server_url';
// Fase 10a-1.1: último entorno reportado por ESE servidor ({url, environment}).
export const SERVER_ENV_KEY = 'finanzapp_server_env';

interface ServerState {
  serverUrl: string | null;
  isConfigured: boolean;
  isLoading: boolean; // el root espera esto en nativo antes de decidir el gate
  // Fase 10a-1.1: entorno según /api/health (null = desconocido / API anterior).
  environment: AppEnvironment | null;
  envKnown: boolean; // hay un valor guardado de este servidor
  envLive: boolean; // la última comprobación de esta sesión respondió
  loadServerUrl: () => Promise<void>;
  setServerUrl: (url: string) => Promise<void>;
  clearServerUrl: () => Promise<void>;
  rememberEnvironment: (url: string, environment: AppEnvironment | null) => Promise<void>;
  markEnvironmentStale: () => void;
}

async function readStoredEnv(url: string): Promise<{ environment: AppEnvironment | null } | null> {
  try {
    const v = JSON.parse((await SecureStore.getItemAsync(SERVER_ENV_KEY)) ?? 'null') as { url?: unknown } | null;
    return v && v.url === url ? { environment: parseEnvironment(v) } : null;
  } catch {
    return null;
  }
}

export const useServerStore = create<ServerState>((set, get) => ({
  serverUrl: null,
  isConfigured: false,
  isLoading: true,
  environment: null,
  envKnown: false,
  envLive: false,

  async loadServerUrl() {
    try {
      const serverUrl = await SecureStore.getItemAsync(SERVER_URL_KEY);
      const stored = serverUrl ? await readStoredEnv(serverUrl) : null;
      set({
        serverUrl,
        isConfigured: serverUrl !== null,
        isLoading: false,
        environment: stored?.environment ?? null,
        envKnown: stored !== null,
        envLive: false,
      });
    } catch {
      set({ serverUrl: null, isConfigured: false, isLoading: false });
    }
  },

  async setServerUrl(url) {
    await SecureStore.setItemAsync(SERVER_URL_KEY, url);
    const stored = await readStoredEnv(url);
    set({ serverUrl: url, isConfigured: true, environment: stored?.environment ?? null, envKnown: stored !== null, envLive: false });
  },

  async clearServerUrl() {
    await SecureStore.deleteItemAsync(SERVER_URL_KEY);
    await SecureStore.deleteItemAsync(SERVER_ENV_KEY);
    set({ serverUrl: null, isConfigured: false, environment: null, envKnown: false, envLive: false });
  },

  // Respuesta de /api/health de `url`: solo cuenta si es el servidor configurado.
  async rememberEnvironment(url, environment) {
    if (get().serverUrl !== url) return;
    set({ environment, envKnown: true, envLive: true });
    try {
      await SecureStore.setItemAsync(SERVER_ENV_KEY, JSON.stringify({ url, environment }));
    } catch {
      /* sin persistir: solo se pierde el "último conocido" */
    }
  },

  markEnvironmentStale() {
    if (get().envLive) set({ envLive: false });
  },
}));
