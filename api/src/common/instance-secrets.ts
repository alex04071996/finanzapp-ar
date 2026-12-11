// ─────────────────────────────────────────────────────────────────────────
// Fase 13-1 — la API se niega a arrancar con secretos vacíos, cortos o de ejemplo (los de
// .env.example). Solo informa QUÉ variable falla y por qué; nunca su valor.
// scripts/install.sh genera secretos válidos para una instancia nueva.
// ─────────────────────────────────────────────────────────────────────────
export const MIN_JWT_SECRET_LENGTH = 32;
export const MIN_DB_PASSWORD_LENGTH = 16;
const PLACEHOLDER = /change[_-]?me|changeme|cambia|ejemplo|example|placeholder|<|>|^x+$|^\*+$/i;

export interface SecretProblem {
  variable: string;
  reason: 'vacía' | 'corta' | 'de ejemplo';
}

function check(variable: string, value: string | undefined, min: number, out: SecretProblem[]): void {
  if (!value) out.push({ variable, reason: 'vacía' });
  else if (PLACEHOLDER.test(value)) out.push({ variable, reason: 'de ejemplo' });
  else if (value.length < min) out.push({ variable, reason: 'corta' });
}

export function instanceSecretProblems(env: NodeJS.ProcessEnv): SecretProblem[] {
  const out: SecretProblem[] = [];
  check('JWT_SECRET', env.JWT_SECRET, MIN_JWT_SECRET_LENGTH, out);
  if (!env.DATABASE_URL) {
    out.push({ variable: 'DATABASE_URL (contraseña de la BD)', reason: 'vacía' });
    return out;
  }
  // Una contraseña con caracteres reservados sin codificar (p. ej. '/' de base64) puede no
  // leerse como URL: entonces no se juzga aquí (Prisma reporta su propio error si no conecta).
  let dbPassword: string | null = null;
  try {
    dbPassword = decodeURIComponent(new URL(env.DATABASE_URL).password);
  } catch {
    dbPassword = null;
  }
  if (dbPassword !== null) check('DATABASE_URL (contraseña de la BD)', dbPassword, MIN_DB_PASSWORD_LENGTH, out);
  return out;
}

/** Lanza (y la API no arranca) si algún secreto no sirve. */
export function assertInstanceSecrets(env: NodeJS.ProcessEnv = process.env): void {
  const problems = instanceSecretProblems(env);
  if (problems.length === 0) return;
  const lines = problems.map((p) => `  - ${p.variable}: ${p.reason}`).join('\n');
  throw new Error(
    `La API no arranca: secretos inválidos (genera unos nuevos con scripts/install.sh):\n${lines}\n` +
      `  JWT_SECRET ≥ ${MIN_JWT_SECRET_LENGTH} caracteres; contraseña de la BD ≥ ${MIN_DB_PASSWORD_LENGTH}; nunca los de ejemplo.`,
  );
}
