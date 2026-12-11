import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, type RenderRouterResult } from 'expo-router/testing-library';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Alert } from 'react-native';
import { beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
// Mismo orden que la app (app/_layout importa primero el store de sesión: ciclo client ↔ stores).
import { useAuthStore } from '@/stores/auth.store';
import { apiClient } from '@/api/client';
import { useServerStore } from '@/stores/server.store';
import { useSyncStore } from '@/offline/runtime';
import { useThemeStore } from '@/stores/theme.store';
import { ACCENTS } from '@/theme/palette';
import { API, IDS } from './fixtures';

// ─────────────────────────────────────────────────────────────────────────
// Fix EXPO-1 — navegación con expo-router 58 REAL y las rutas REALES de app/(app)
// (layout de pestañas incluido). En 1.18.0 las secciones sin botón usaban
// `href: null` (= `hidden` en expo-router 58): al abrirlas, el navegador redirigía
// al Inicio (Ajustes "en blanco"). Aquí cada una de las 8 secciones con `anchor`
// abre su raíz (y su detalle, si tiene), sin redirigir ni caer en el error boundary,
// y "atrás" vuelve a la raíz de la sección y luego al Inicio.
// El API responde con datos ficticios (fixtures.ts); sin motor offline ni avisos reales.
// ─────────────────────────────────────────────────────────────────────────

jest.mock('@/offline/useOfflineRuntime', () => ({ useOfflineRuntime: () => {} }));
// Deslizar para borrar (Reanimated + gestos) no corre en Jest: solo dibuja su contenido.
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: ({ children }: { children: unknown }) => children,
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationHandler: () => {},
  setNotificationChannelAsync: async () => null,
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  getLastNotificationResponseAsync: async () => null,
  clearLastNotificationResponseAsync: async () => {},
  getPermissionsAsync: async () => ({ granted: true, status: 'granted', canAskAgain: true }),
  requestPermissionsAsync: async () => ({ granted: true, status: 'granted', canAskAgain: true }),
  getAllScheduledNotificationsAsync: async () => [],
  cancelAllScheduledNotificationsAsync: async () => {},
  scheduleNotificationAsync: async () => 'id',
}));

// API ficticio: ruta conocida → 200 con su fixture; cualquier otra → 404 (la pantalla
// muestra su error normal, nunca el boundary).
const puts: { path: string; body: unknown }[] = [];
const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const path = (config.url ?? '').split('?')[0];
  // Fase 12-2: guardar la apariencia responde lo guardado.
  // Fase 12-3: marcar leída una alerta.
  if (config.method === 'put' && /^\/api\/notifications\/[^/]+\/read$/.test(path)) {
    puts.push({ path, body: null });
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
  }
  if (config.method === 'put' && path === '/api/preferences/appearance') {
    const body = JSON.parse(String(config.data)) as object;
    puts.push({ path, body });
    return { data: { ...body, updated_at: '2026-12-03T22:00:00.000Z' }, status: 200, statusText: 'OK', headers: {}, config };
  }
  if (path in API) return { data: API[path], status: 200, statusText: 'OK', headers: {}, config };
  throw Object.assign(new Error('404'), {
    isAxiosError: true,
    config,
    response: { status: 404, data: { statusCode: 404, code: 'NOT_FOUND', message: 'sin fixture' }, headers: {}, config },
  });
};

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

// Raíz mínima: los proveedores de app/_layout, sin su arranque (servidor, sesión, base local).
function Root() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={qc}>
        <SafeAreaProvider initialMetrics={METRICS}>
          <Stack screenOptions={{ headerShown: false }} />
        </SafeAreaProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}

// Todas las rutas reales de app/(app) (las pilas declaran todas sus pantallas).
const APP_DIR = join(__dirname, '..', '..', 'app');
function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const full = join(dir, f);
    return statSync(full).isDirectory() ? routeFiles(full) : f.endsWith('.tsx') ? [full] : [];
  });
}
const ROUTES: Record<string, unknown> = { _layout: Root };
for (const file of routeFiles(join(APP_DIR, '(app)'))) {
  ROUTES[relative(APP_DIR, file).replace(/\.tsx$/, '')] = require(file);
}

const BOUNDARY = 'Algo salió mal';

async function settle() {
  // renderRouter usa timers falsos: avanzar deja terminar consultas y navegación.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(100);
  });
}

async function go(fn: () => void) {
  await act(async () => fn());
  await settle();
}

async function start(): Promise<RenderRouterResult> {
  const r = await renderRouter(ROUTES as never, { initialUrl: '/' });
  await settle();
  expect(r.getPathname()).toBe('/');
  return r;
}

beforeAll(() => {
  apiClient.defaults.adapter = adapter;
});

beforeEach(() => {
  qc.clear();
  useServerStore.setState({ serverUrl: 'http://servidor.test', isConfigured: true, isLoading: false, environment: 'dev', envKnown: true, envLive: true });
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    accessToken: 'token-de-prueba',
    user: { id: 'u1', username: 'ana', full_name: 'Ana Prueba', email: 'ana@ejemplo.test', created_at: '2026-01-01T00:00:00.000Z' } as never,
  });
  useSyncStore.setState({ connection: 'online' });
});

// Las 8 secciones convertidas a `anchor` (Expo 58) + Ingresos extra (Fase 11-1): texto de su raíz y, si la tiene,
// una pantalla de detalle con su texto. Presupuesto y Metas no tienen detalle.
const SECTIONS: { name: string; root: string; detail?: { path: string; pathname: string; text: string } }[] = [
  { name: 'settings', root: 'Mi cuenta', detail: { path: '/settings/pending', pathname: '/settings/pending', text: 'Todo sincronizado' } },
  { name: 'credit', root: 'Tarjetas de crédito', detail: { path: `/credit/${IDS.card}`, pathname: `/credit/${IDS.card}`, text: 'Compra de prueba' } },
  { name: 'debit', root: 'Cuentas de débito', detail: { path: `/debit/${IDS.account}`, pathname: `/debit/${IDS.account}`, text: 'Gasto de prueba' } },
  { name: 'loans', root: 'Activos (1)', detail: { path: `/loans/${IDS.loan}`, pathname: `/loans/${IDS.loan}`, text: 'Tabla de pagos' } },
  { name: 'investments', root: 'Activas (1)', detail: { path: `/investments/${IDS.investment}`, pathname: `/investments/${IDS.investment}`, text: 'Neto esperado' } },
  {
    name: 'recurring',
    root: 'Internet de prueba',
    detail: { path: `/recurring/confirm?template=${IDS.template}&date=${IDS.due}`, pathname: '/recurring/confirm', text: 'Confirmar y registrar' },
  },
  { name: 'income', root: 'Por cobrar de trabajos', detail: { path: `/income/${IDS.job}`, pathname: `/income/${IDS.job}`, text: 'Ganancia neta' } }, // Fase 11-1
  { name: 'budget', root: 'Por categoría' },
  { name: 'plans', root: 'Disponible sin comprometer' },
];

describe('Fix EXPO-1: navegación de las secciones (expo-router 58)', () => {
  it('la barra de pestañas solo muestra Inicio, Crédito, Débito y Alertas', async () => {
    await start();
    const labels = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel ?? '');
    for (const tab of ['Inicio', 'Crédito', 'Débito', 'Alertas']) expect(screen.getAllByText(tab).length).toBeGreaterThan(0);
    for (const hidden of ['settings', 'plans', 'investments', 'loans', 'budget', 'recurring', 'income']) {
      expect(screen.queryByText(hidden)).toBeNull();
      expect(labels.some((l: string) => l.includes(hidden))).toBe(false);
    }
  });

  it.each(SECTIONS)('$name: abre la raíz (y su detalle) sin redirigir al Inicio ni caer en el error boundary', async (s) => {
    const r = await start();

    await go(() => router.push(`/${s.name}` as never));
    expect(r.getPathname()).toBe(`/${s.name}`);
    expect(screen.queryByText(BOUNDARY)).toBeNull();
    expect(screen.getAllByText(s.root).length).toBeGreaterThan(0);

    if (s.detail) {
      await go(() => router.push(s.detail!.path as never));
      expect(r.getPathname()).toBe(s.detail.pathname);
      expect(screen.queryByText(BOUNDARY)).toBeNull();
      expect(screen.getAllByText(s.detail.text).length).toBeGreaterThan(0);

      // Atrás desde el detalle: a la raíz de la sección (anchor).
      await go(() => router.back());
      expect(r.getPathname()).toBe(`/${s.name}`);
      expect(screen.getAllByText(s.root).length).toBeGreaterThan(0);
    }

    // Atrás desde la raíz: al Inicio (backBehavior="initialRoute").
    await go(() => router.back());
    expect(r.getPathname()).toBe('/');
  });

  it('Ajustes: fila "Servidor" con el entorno, interruptor de huella y cerrar sesión', async () => {
    const r = await start();
    await go(() => router.push('/settings'));
    expect(r.getPathname()).toBe('/settings');
    expect(screen.queryByText(BOUNDARY)).toBeNull();

    // Fila "Servidor" (ServerInfo): URL guardada y entorno que reporta el servidor.
    // ("Servidor" también aparece en el estado de sincronización.)
    expect(screen.getAllByText('Servidor').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('http://servidor.test')).toBeTruthy();
    expect(screen.getByLabelText('Entorno DESARROLLO')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Pedir huella al abrir' })).toBeTruthy();
    expect(screen.getByText('Cerrar sesión')).toBeTruthy();
  });

  it('Ingresos extra: el cobro de un trabajo y la venta rápida abren su formulario (sin redirigir)', async () => {
    const r = await start();
    await go(() => router.push('/income'));
    await go(() => router.push(`/income/pay?job=${IDS.job}` as never));
    expect(r.getPathname()).toBe('/income/pay');
    expect(screen.queryByText(BOUNDARY)).toBeNull();
    expect(screen.getAllByText('Con desglose de factura').length).toBeGreaterThan(0); // trabajo con factura
    await go(() => router.back());
    await go(() => router.push('/income/sale'));
    expect(r.getPathname()).toBe('/income/sale');
    expect(screen.getAllByText('Registrar venta').length).toBeGreaterThan(0);
    // Fase 11-2: tipo y origen; los orígenes ya usados (paquete/servidor) se sugieren.
    expect(screen.getByRole('radio', { name: 'Artículo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Usar origen Mercado Libre' })).toBeTruthy();
  });

  it('Alertas: sin pendientes y la sección "Historial" con las leídas (Fase 12-1)', async () => {
    const r = await start();
    await go(() => router.push('/notifications'));
    expect(r.getPathname()).toBe('/notifications');
    expect(screen.queryByText(BOUNDARY)).toBeNull();
    expect(screen.getByText('No tienes notificaciones pendientes')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Historial' })).toBeTruthy();
    expect(screen.getByText('Dividendo esperado: WALMEX*')).toBeTruthy();
  });

  it('una sección abierta desde otra sección (Inicio → Préstamos → Ajustes) tampoco redirige', async () => {
    const r = await start();
    await go(() => router.push('/loans'));
    await go(() => router.push('/settings/pending'));
    expect(r.getPathname()).toBe('/settings/pending');
    expect(screen.queryByText(BOUNDARY)).toBeNull();
  });

  it('Ajustes → Apariencia (Fase 12-2): con conexión guarda y aplica; sin conexión, deshabilitado', async () => {
    useThemeStore.setState({ preference: 'light', accent: 'indigo', isLoading: false });
    puts.length = 0;
    await start();
    await go(() => router.push('/settings'));
    for (const name of ['☀️ Claro', '🌙 Oscuro', '⚙️ Sistema', ...Object.values(ACCENTS).map((a) => a.label)]) expect(screen.getByRole('radio', { name })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Índigo' }).props.accessibilityState).toMatchObject({ checked: true, disabled: false });
    await go(() => fireEvent.press(screen.getByRole('radio', { name: 'Turquesa' })));
    expect(puts).toEqual([{ path: '/api/preferences/appearance', body: { mode: 'light', accent: 'teal' } }]);
    expect(useThemeStore.getState().accent).toBe('teal'); // se aplica al guardar

    await act(async () => useSyncStore.setState({ connection: 'offline' }));
    await settle();
    expect(screen.getByText(/Requiere conexión/)).toBeTruthy();
    const cyan = screen.getByRole('radio', { name: 'Cian' });
    expect(cyan.props.accessibilityState).toMatchObject({ disabled: true });
    await go(() => fireEvent.press(cyan));
    expect(puts).toHaveLength(1); // guarda: nada sale sin conexión
    expect(useThemeStore.getState().accent).toBe('teal');
  });

  it('Alertas: «Recurrentes sugeridas» se marca leída y avisa que se revisan en la web (Fase 12-3)', async () => {
    const saved = API['/api/notifications'];
    API['/api/notifications'] = {
      count: 1,
      notifications: [{
        id: 'n-sug', type: 'recurring_suggestions', title: 'Hay 2 recurrentes sugeridas', message: 'Revísalas en la web.',
        scheduled_for: '2026-12-05T09:45:00.000Z', sent_at: '2026-12-05T09:45:00.000Z', read_at: null,
        reference_id: 'abc', reference_type: 'recurring_suggestions', created_at: '2026-12-05T09:45:00.000Z',
      }],
      history: [],
    };
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[0]?.onPress?.());
    puts.length = 0;
    try {
      const r = await start();
      await go(() => router.push('/notifications'));
      expect(screen.getByText('Recurrentes sugeridas')).toBeTruthy();
      await go(() => fireEvent.press(screen.getByText('Hay 2 recurrentes sugeridas')));
      expect(puts).toEqual([{ path: '/api/notifications/n-sug/read', body: null }]);
      expect(alert).toHaveBeenCalledWith('Recurrentes sugeridas', expect.stringContaining('se revisan en la web'), expect.anything());
      expect(r.getPathname()).toBe('/notifications'); // sin pantalla en el teléfono
    } finally {
      API['/api/notifications'] = saved;
      alert.mockRestore();
    }
  });
});
