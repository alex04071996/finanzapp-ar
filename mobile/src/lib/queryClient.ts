import { QueryClient } from '@tanstack/react-query';

// Cliente único de TanStack Query (Fase 6-2: también lo usa el motor de
// sincronización para refrescar las pantallas tras enviar pendientes).
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2 * 60 * 1000, // 2 min: navegar entre tabs no redispara requests
      gcTime: 10 * 60 * 1000, // 10 min en caché
      refetchOnWindowFocus: false, // no refetch al volver a la app
      refetchOnMount: true, // sí refetch al montar por primera vez
      retry: 1,
    },
  },
});
