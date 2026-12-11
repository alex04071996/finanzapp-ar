// ─────────────────────────────────────────────────────────────────────────
// Fase 13-1 — modo instalación (primer uso seguro). Sin usuarios en la BD, la API genera un
// token aleatorio al arrancar y lo escribe UNA vez en su log; crear el administrador exige
// ese token. Con el administrador creado, el modo se cierra para siempre.
// GET /api/setup/status (público) · POST /api/setup (público; límite de intentos por IP)
// ─────────────────────────────────────────────────────────────────────────

export interface SetupStatusResponse {
  required: boolean; // true = sin usuarios: falta crear el administrador
}

export interface SetupRequest {
  token: string; // el del log de la API
  username: string; // 3–50: letras, números o guion
  password: string; // política mínima: ≥ 12 caracteres, distinta del usuario
  full_name?: string | null;
}

export interface SetupResponse {
  username: string; // ya puede iniciar sesión
}
