import { Block } from '@/features/resumen/Block';
import { environmentText, type ServerInfo } from '@/lib/server-env';
import { useServerInfo } from '@/lib/useServerInfo';

// Fase 10a-1.1 — fila "Servidor" (solo lectura): URL y entorno TAL COMO LO
// REPORTA el servidor en /api/health. Sin conexión: el último valor conocido,
// marcado como tal. API anterior (sin `environment`): "Desconocido".
export function ServerSection() {
  return <ServerDetails info={useServerInfo()} />;
}

export function ServerDetails({ info }: { info: ServerInfo }) {
  const note =
    info.source === 'last-known'
      ? info.offline
        ? 'Último valor conocido · sin conexión'
        : 'Último valor conocido'
      : info.source === 'offline'
        ? 'Sin conexión'
        : null;
  return (
    <Block title="Servidor">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">URL</dt>
        <dd className="min-w-0 break-all">{info.url}</dd>
        <dt className="text-muted-foreground">Entorno</dt>
        <dd>
          <span className="font-semibold">{environmentText(info)}</span>
          {note && <span className="text-muted-foreground"> ({note})</span>}
        </dd>
      </dl>
    </Block>
  );
}
