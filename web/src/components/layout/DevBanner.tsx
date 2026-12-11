import { useServerInfo } from '@/lib/useServerInfo';

// Franja DESARROLLO (Fase 10a-1.1): se muestra cuando el SERVIDOR reporta
// environment = 'dev' en /api/health (sin conexión, el último valor conocido).
// En prod, con una API anterior o con un valor desconocido: nada.
export function DevBanner() {
  const { environment } = useServerInfo();
  if (environment !== 'dev') return null;
  return (
    <div
      role="note"
      aria-label="Entorno de desarrollo"
      className="bg-(--dev-banner-bg) py-0.5 text-center text-[0.6875rem] font-bold tracking-[0.2em] text-(--dev-banner-fg) uppercase"
    >
      Desarrollo
    </div>
  );
}
