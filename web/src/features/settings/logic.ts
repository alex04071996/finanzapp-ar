import type { ChangePasswordRequest, SecurityQuestionSetup, UpdateProfileRequest } from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Ajustes de la web (Fase 3c-4). Validaciones equivalentes a los DTO del API
// (UpdateProfileDto, ChangePasswordDto, SetSecurityQuestionsDto). Los textos
// de las preguntas y las listas de instancia son los mismos que el móvil.
// ─────────────────────────────────────────────────────────────────────────

export const SECURITY_QUESTIONS = [
  '¿Cuál es el nombre de tu primera mascota?',
  '¿En qué ciudad naciste?',
  '¿Cuál es el nombre de tu escuela primaria?',
  '¿Cuál es el segundo nombre de tu madre?',
  '¿Cuál era la marca y modelo de tu primer auto?',
  '¿Cuál es el nombre de tu mejor amigo de la infancia?',
  '¿Cuál es el nombre de la calle donde creciste?',
  '¿Cuál es tu película favorita de la infancia?',
  '¿Cuál es el apodo que te ponían de niño?',
  '¿Cuál es el nombre del lugar donde tus padres se conocieron?',
] as const;

export const TIMEZONE_GROUPS: { region: string; zones: string[] }[] = [
  {
    region: 'América',
    zones: [
      'America/Monterrey',
      'America/Mexico_City',
      'America/New_York',
      'America/Chicago',
      'America/Denver',
      'America/Los_Angeles',
      'America/Bogota',
      'America/Lima',
      'America/Santiago',
      'America/Argentina/Buenos_Aires',
      'America/Sao_Paulo',
    ],
  },
  { region: 'Europa', zones: ['Europe/Madrid', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Rome', 'Europe/Moscow'] },
  { region: 'Asia', zones: ['Asia/Tokyo', 'Asia/Shanghai', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Bangkok'] },
  { region: 'Otros', zones: ['UTC', 'Pacific/Auckland', 'Australia/Sydney'] },
];

// Moneda → locale por omisión (mismo mapa que el móvil, CURRENCY_LOCALE_MAP).
export const CURRENCY_LOCALE: Record<string, string> = {
  MXN: 'es-MX',
  USD: 'en-US',
  EUR: 'es-ES',
  GBP: 'en-GB',
  BRL: 'pt-BR',
  ARS: 'es-AR',
  COP: 'es-CO',
  CLP: 'es-CL',
  PEN: 'es-PE',
  UYU: 'es-UY',
};
export const CURRENCIES = Object.keys(CURRENCY_LOCALE);
export const LOCALES = [...new Set(Object.values(CURRENCY_LOCALE))];

type Result<T, K extends string> = { ok: true; value: T } | { ok: false; errors: Partial<Record<K, string>> };
const clean = <K extends string>(e: Partial<Record<K, string | undefined>>) =>
  Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Partial<Record<K, string>>;

// ── Perfil: solo se envía lo que cambió (cambiar usuario o correo cierra TODAS las sesiones) ──
export interface ProfileState {
  full_name: string;
  username: string;
  email: string;
}
export type ProfileField = keyof ProfileState;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateProfile(
  s: ProfileState,
  original: { full_name: string | null; username: string; email: string | null },
): Result<{ body: UpdateProfileRequest; endsSessions: boolean }, ProfileField> {
  const name = s.full_name.trim();
  const username = s.username.trim();
  const email = s.email.trim();
  const errors = clean<ProfileField>({
    full_name: name && name.length > 150 ? 'El nombre admite máximo 150 caracteres' : undefined,
    username: username.length < 3 || username.length > 50 ? 'El usuario debe tener entre 3 y 50 caracteres' : undefined,
    email: email && (!EMAIL_RE.test(email) || email.length > 255) ? 'Escribe un correo válido' : undefined,
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  const body: UpdateProfileRequest = {};
  if (name && name !== (original.full_name ?? '')) body.full_name = name;
  if (username !== original.username) body.username = username;
  if (email && email !== (original.email ?? '')) body.email = email;
  return { ok: true, value: { body, endsSessions: body.username !== undefined || body.email !== undefined } };
}

// ── Contraseña (la actual no se pide si es la predeterminada) ──
export interface PasswordState {
  current: string;
  next: string;
  confirm: string;
}
export type PasswordField = keyof PasswordState;
export const PASSWORD_MIN = 12; // Fase 13-1: = PASSWORD_MIN_LENGTH del API (política mínima)

export function validatePassword(s: PasswordState, isDefault: boolean): Result<ChangePasswordRequest, PasswordField> {
  const errors = clean<PasswordField>({
    current: !isDefault && !s.current ? 'Escribe tu contraseña actual' : undefined,
    next:
      s.next.length < PASSWORD_MIN
        ? `La nueva contraseña debe tener al menos ${PASSWORD_MIN} caracteres`
        : !isDefault && s.next === s.current
          ? 'La nueva contraseña debe ser distinta de la actual'
          : undefined,
    confirm: s.confirm !== s.next ? 'Las contraseñas no coinciden' : undefined,
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: isDefault ? { new_password: s.next } : { current_password: s.current, new_password: s.next } };
}

// ── Preguntas de seguridad: 3 distintas, respuesta obligatoria (≤ 200) ──
export interface QuestionRow {
  index: string; // '' = sin elegir
  answer: string;
}

export function validateQuestions(rows: QuestionRow[]): Result<SecurityQuestionSetup[], `q${number}`> {
  const errors: Partial<Record<`q${number}`, string>> = {};
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    if (!r.index) errors[`q${i}`] = 'Elige una pregunta';
    else if (seen.has(r.index)) errors[`q${i}`] = 'Elige preguntas distintas';
    else if (!r.answer.trim()) errors[`q${i}`] = 'Escribe la respuesta';
    else if (r.answer.trim().length > 200) errors[`q${i}`] = 'La respuesta admite máximo 200 caracteres';
    if (r.index) seen.add(r.index);
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: rows.map((r) => ({ question_index: Number(r.index), answer: r.answer.trim() })) };
}

// Vista previa del formato con la moneda y el locale elegidos.
export function formatPreview(currency: string, locale: string): string {
  try {
    const money = new Intl.NumberFormat(locale, { style: 'currency', currency }).format(1234.56);
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 10, 23)));
    return `${money} · ${date}`;
  } catch {
    return '—';
  }
}
