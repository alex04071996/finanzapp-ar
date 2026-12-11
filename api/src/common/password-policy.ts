// ─────────────────────────────────────────────────────────────────────────
// Fase 13-1 — política mínima de contraseña (instalación, registro, cambio y recuperación).
// ≥ 12 caracteres, ≤ 128, distinta del usuario, no un solo carácter repetido ni una de las
// más comunes. Los clientes replican el mínimo (PASSWORD_MIN_LENGTH) para avisar antes.
// ─────────────────────────────────────────────────────────────────────────
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

const COMMON = new Set([
  '123456789012', '1234567890123', '12345678901234', 'contrasena123', 'contraseña123', 'password1234',
  'password12345', 'qwertyuiop12', 'qwerty123456', 'abcdefghijkl', 'finanzapp123', 'administrador',
]);

/** Motivo por el que la contraseña no cumple la política, o null si cumple. */
export function passwordPolicyError(password: string, username?: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`;
  if (password.length > PASSWORD_MAX_LENGTH) return `La contraseña debe tener como máximo ${PASSWORD_MAX_LENGTH} caracteres`;
  const lower = password.toLowerCase();
  if (username && lower.includes(username.trim().toLowerCase()) && username.trim().length >= 3) return 'La contraseña no puede contener el nombre de usuario';
  if (/^(.)\1+$/.test(password)) return 'La contraseña no puede ser un solo carácter repetido';
  if (COMMON.has(lower)) return 'Esa contraseña es demasiado común';
  return null;
}
