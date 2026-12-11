import type { QueryClient } from '@tanstack/react-query';

export interface RouterContext {
  queryClient: QueryClient;
}

// staticData tipado por ruta: título y si la ruta está disponible en el shell
// móvil (< 768 px). Las que no lo declaran muestran "Disponible en escritorio".
declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    title?: string;
    mobile?: boolean;
  }
}
