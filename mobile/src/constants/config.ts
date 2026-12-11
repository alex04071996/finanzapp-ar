// Clave en SecureStore para el refresh token (cliente mobile/web).
export const REFRESH_TOKEN_KEY = 'finanzapp_refresh_token';

// Clave en SecureStore para la preferencia de tema (system/light/dark).
export const THEME_KEY = 'finanzapp_theme';
export const ACCENT_KEY = 'finanzapp_accent'; // Fase 12-2: caché del acento guardado en el usuario

// Fase 4: UUID del dispositivo (SecureStore), enviado en el login.
export const DEVICE_ID_KEY = 'finanzapp_device_id';

// Fase 5 (SecureStore): llave de la base cifrada (hex de 256 bits), marca de
// migración completada, bloqueo con huella y hora de los avisos.
export const DB_KEY_KEY = 'finanzapp_db_key';
export const DB_ENCRYPTED_KEY = 'finanzapp_db_encrypted';
export const LOCK_ENABLED_KEY = 'finanzapp_lock_enabled';
export const NOTIF_HOUR_KEY = 'finanzapp_notif_hour';
export const NOTIF_ASKED_KEY = 'finanzapp_notif_asked';

// Fase 6-2 (SecureStore): id del usuario con sesión, para saber de quién son los
// pendientes y la caché offline aunque la app arranque sin servidor (sin perfil).
export const USER_ID_KEY = 'finanzapp_user_id';

export const QUERY_KEYS = {
  SUMMARY: ['summary'] as const,
  CREDIT_CARDS: ['credit', 'cards'] as const,
  DEBIT_ACCOUNTS: ['debit', 'accounts'] as const,
  DEBIT_ACCOUNT: (id: string) => ['debit', 'accounts', id] as const,
  DEBIT_TRANSACTIONS: (id: string) =>
    ['debit', 'accounts', id, 'transactions'] as const,
  DEBIT_PERIOD: ['debit', 'periods', 'current'] as const,
  DEBIT_PERIODS: ['debit', 'periods'] as const,
  NOTIFICATIONS: ['notifications'] as const,
  SECURITY_QUESTIONS: ['auth', 'security-questions'] as const,
  SECURITY_QUESTIONS_STATUS: ['auth', 'security-questions', 'status'] as const,
  INVITATION_CODES: ['admin', 'invitation-codes'] as const,
  INSTANCE_CONFIG: ['instance-config'] as const,
  RECURRING_PENDING: ['recurring', 'pending'] as const, // Fase 8a-1
  BUDGET: ['budget', 'current'] as const, // Fase 8a-2
  PLANS: ['plans'] as const, // Fase 8b-1
  PROJECTION: ['projection', 3] as const, // Fase 8b-2
  LOANS: ['loans'] as const, // Fase 9-1
  INVESTMENTS: ['investments'] as const, // Fase 10a-1
  PROPERTIES: ['properties'] as const, // Fase 10a-2
  BROKERS: ['brokers'] as const, // Fase 10b
  JOBS: ['jobs'] as const, // Fase 11-1
  EXPECTED_DIVIDENDS: ['brokers', 'expected-dividends'] as const, // Fase 10b-1
};

// Moneda → locale, para reconfigurar formatCurrency dinámicamente (v1.2-C).
export const CURRENCY_LOCALE_MAP: Record<string, string> = {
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
