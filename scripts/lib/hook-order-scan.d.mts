// Tipos de hook-order-scan.mjs (Fix C1). `ts` es el módulo `typescript` de quien lo usa.
export function listSources(dir: string, out?: string[]): string[];
export function scanHookOrder(ts: unknown, files: string[], base?: string): string[];
