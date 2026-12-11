import { useQuery } from '@tanstack/react-query';
import { healthQuery } from './queries';
import { readLastKnown, resolveServerInfo, serverUrl, type ServerInfo } from './server-env';

// Fase 10a-1.1: entorno del servidor para la franja y Ajustes (ver server-env.ts).
export function useServerInfo(): ServerInfo {
  const url = serverUrl();
  const q = useQuery(healthQuery());
  return resolveServerInfo(url, q, readLastKnown(url));
}
