import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './styles/index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setNonce } from 'get-nonce';
import { configureClient } from './lib/api/client';
import { requestReauth } from './lib/auth/reauth';
import { markSignedOut } from './lib/auth/session';
import { cleanLegacyStorage } from './lib/legacy-storage';
import { queryClient } from './lib/query';
import { routeTree } from './routeTree.gen';

// Fase 3d — CSP de producción: las etiquetas <style> que inyecta Radix al abrir
// diálogos (react-remove-scroll → react-style-singleton → get-nonce) llevan el
// nonce por petición que nginx escribe en esta meta (style-src 'nonce-…'). En
// dev (sin nginx) queda el marcador y no se usa.
const cspNonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content;
if (cspNonce && cspNonce !== '__CSP_NONCE__') setNonce(cspNonce);

cleanLegacyStorage();

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

// Cliente HTTP ↔ UI: sesión caducada → login (conservando a dónde volver);
// 403 REAUTH_REQUIRED → modal de confirmación de contraseña.
configureClient({
  onSessionExpired: () => {
    markSignedOut();
    queryClient.clear();
    const here = router.state.location.href;
    if (!here.startsWith('/login')) {
      void router.navigate({ to: '/login', search: { redirect: here } });
    }
  },
  requestReauth,
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
