// ───────────────────────── Auth ─────────────────────────

export type DeviceType = 'mobile' | 'web';

// Login con device_type 'mobile': el refresh_token va en el body (el cliente lo
// guarda en almacenamiento seguro).
export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

// Login con device_type 'web' (Fase 3a): el refresh_token NUNCA va en el body;
// viaja solo en la cookie HttpOnly (SameSite=Strict, path /api/auth).
export interface WebLoginResponse {
  access_token: string;
  expires_in: number;
}

export interface AuthUser {
  id: string;
  username: string;
  full_name: string | null;
  email: string | null;
  created_at: string;
}

export interface SecurityQuestionItem {
  question_index: number;
  question_text: string;
}

export interface SecurityQuestionSetup {
  question_index: number;
  answer: string;
}

export interface RecoveryFindResponse {
  recovery_token: string;
  questions: SecurityQuestionItem[];
}

export interface InvitationCode {
  id: string;
  code: string;
  created_at: string;
  used: boolean;
  used_at: string | null;
}

// Respuesta genérica de mutaciones de cuenta.
export interface AccountMutationResponse {
  updated: boolean;
  sessions_invalidated: boolean;
}

export interface MessageResponse {
  message: string;
}

export interface SecurityQuestionsStatus {
  configured: boolean;
}

// ── Requests ──
export interface LoginRequest {
  username: string;
  password: string;
  device_type: DeviceType;
  // Fase 4: UUID estable del dispositivo/navegador. Un login nuevo con el mismo
  // device_id REEMPLAZA la sesión anterior de ese dispositivo. Opcional.
  device_id?: string;
}

// Móvil: refresh_token en el body. Web: body vacío, el token va en la cookie.
// Fase 4: rotate=true (móvil ≥ 1.3.0) → renovación deslizante: el servidor emite un
// refresh token NUEVO (vigencia renovada) y el cliente debe guardarlo. La web rota
// siempre (cookie). Sin rotate, comportamiento anterior (APK 1.2.2).
export interface RefreshRequest {
  refresh_token?: string;
  rotate?: boolean;
}

export interface RefreshResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string; // solo móvil con rotate=true
}

// POST /auth/reauth (Fase 3a): confirma la contraseña de una sesión web marcada
// con reauth_required. Incorrecta → 401 { code: 'INVALID_PASSWORD' }.
export interface ReauthRequest {
  password: string;
}

export interface ReauthResponse {
  reauthenticated: true;
}

export interface RegisterRequest {
  username: string;
  password: string;
  confirm_password: string;
  full_name?: string;
  email?: string;
  invitation_code: string;
  security_questions: SecurityQuestionSetup[];
}

export interface RecoveryFindRequest {
  identifier: string;
}

export interface RecoveryVerifyRequest {
  recovery_token: string;
  answers: string[];
}

export interface RecoveryVerifyResponse {
  reset_token: string;
}

export interface RecoveryResetRequest {
  reset_token: string;
  new_password: string;
}

export interface UpdateProfileRequest {
  full_name?: string;
  email?: string;
  username?: string;
}

export interface ChangePasswordRequest {
  current_password?: string; // opcional: se omite en el flujo de primer uso
  new_password: string;
}

export interface SetupSecurityQuestionsRequest {
  questions: SecurityQuestionSetup[];
}

// Fase 13-2 (M-1/L-5): lista de sesiones activas (Ajustes → web), con
// revocación individual. device_type es un dato que declara el cliente, no un
// control de seguridad (sin TOTP/2FA en esta fase).
export interface SessionSummary {
  id: string;
  device_type: DeviceType;
  device_id: string | null;
  created_at: string;
  last_activity_at: string;
  expires_at: string;
  current: boolean;
}
