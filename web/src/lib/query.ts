import { QueryClient, type QueryFunctionContext, type QueryKey } from '@tanstack/react-query';
import { ApiRequestError, ReauthCancelledError, SessionExpiredError } from './api/errors';
import type { RequestOptions } from './api/client';

// Sin refetchInterval (nada de sondeo). refetchOnWindowFocus permitido.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (failureCount, error) => {
        if (error instanceof SessionExpiredError) return false;
        if (error instanceof ReauthCancelledError) return false;
        if (error instanceof ApiRequestError && error.status < 500) return false;
        return failureCount < 2;
      },
    },
    mutations: { retry: false },
  },
});

// Opciones de petición para el queryFn. Qué cuenta como ACTIVIDAD (decisión 2
// de la Fase 3a): la PRIMERA carga de datos de una pantalla la provoca la
// navegación del usuario → cuenta. Los REFETCH (volver a la ventana, tras
// invalidar, recarga en segundo plano) son automáticos → X-Background: 1.
export function queryRequestOptions(
  ctx: Pick<QueryFunctionContext<QueryKey>, 'queryKey' | 'signal'>,
): Pick<RequestOptions, 'background' | 'signal'> {
  const state = queryClient.getQueryState(ctx.queryKey);
  return { background: (state?.dataUpdatedAt ?? 0) > 0, signal: ctx.signal };
}
