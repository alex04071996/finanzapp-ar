import type { AppEnvironment } from '@finanzapp/contracts';

// Fase 10a-1.1 — entorno del servidor (APP_ENV). Cada CT lo define EXPLÍCITAMENTE
// (deploy/docker-compose.prod.yml → prod; docker-compose.dev.yml → dev). No hay
// valor por omisión: un valor ausente o inválido detiene el arranque (main.ts),
// para que dev nunca pueda parecer prod. /api/health lo reporta tal cual y los
// clientes lo muestran en Ajustes y en la franja DESARROLLO.
export const APP_ENVIRONMENTS: readonly AppEnvironment[] = ['prod', 'dev'];

export function parseAppEnv(raw: string | undefined): AppEnvironment {
  const v = raw?.trim();
  if (v === 'prod' || v === 'dev') return v;
  throw new Error(
    `APP_ENV inválido (${v ? JSON.stringify(v) : 'sin definir'}): debe ser "prod" o "dev" y definirse en la configuración del CT.`,
  );
}

export const appEnvironment = (): AppEnvironment => parseAppEnv(process.env.APP_ENV);
