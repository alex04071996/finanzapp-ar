import { ServerInfo } from './ServerInfo';
import { useServerStore } from '@/stores/server.store';
import { useSyncStore } from '@/offline/runtime';

// Fase 10a-1.1 — fila "Servidor" de Ajustes con el estado del servidor guardado.
export function ServerCard() {
  const url = useServerStore((s) => s.serverUrl);
  const environment = useServerStore((s) => s.environment);
  const known = useServerStore((s) => s.envKnown);
  const live = useServerStore((s) => s.envLive);
  const offline = useSyncStore((s) => s.connection === 'offline');
  return <ServerInfo url={url} view={{ environment, known, live, offline }} />;
}
