import type {
  AccountType,
  CreateAccountRequest,
  DebitStatementQuery,
  InvestmentConfig,
  PaymentFrequency,
  UpdateAccountRequest,
  UpdateInvestmentConfigRequest,
} from '@finanzapp/contracts';
import { parseMoney, type Errors, type Result } from '@/features/movements/forms/validation';
import { labelOf } from '@/lib/labels';

// ─────────────────────────────────────────────────────────────────────────
// Lógica de las pantallas de Débito (Fase 3c-3), pura y probada. Replica las
// validaciones de CreateAccountDto / UpdateAccountDto / ConfigureInvestmentDto;
// el servidor sigue siendo la autoridad.
// ─────────────────────────────────────────────────────────────────────────

// Mismos textos que el móvil (mobile/src/components/debit/frequency.ts).
export const FREQUENCY_LABELS: Record<PaymentFrequency, string> = {
  daily: 'Diaria',
  monthly: 'Mensual',
  quarterly: 'Trimestral',
  four_monthly: 'Cuatrimestral',
  semi_annual: 'Semestral',
};
export const FREQUENCY_OPTIONS = (Object.keys(FREQUENCY_LABELS) as PaymentFrequency[]).map((value) => ({
  value,
  label: FREQUENCY_LABELS[value],
}));

export const ACCOUNT_NAME_MAX = 100; // @MaxLength(100)
// @Min(0.01) @Max(100) @IsNumber({ maxDecimalPlaces: 4 }); la columna es Decimal(6,4),
// así que el máximo que realmente se guarda es 99.9999.
export const RATE_MIN = 0.01;
export const RATE_MAX = 99.9999;
export const CAP_NOTE = 'Cambiar el tope solo afecta depósitos futuros: el excedente que ya existe no se mueve.';

const RATE_RE = /^\d+(\.\d{1,4})?$/;

// "10" / "10.25" / " 9.5 " → número; null si no es un número con ≤ 4 decimales.
export function parseRate(input: string): number | null {
  const s = input.trim().replace(/\s*%$/, '');
  if (!RATE_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function rateError(input: string): string | undefined {
  if (input.trim() === '') return 'La tasa anual es obligatoria';
  const n = parseRate(input);
  if (n === null) return 'La tasa debe ser un número con máximo 4 decimales';
  if (n < RATE_MIN || n > RATE_MAX) return `La tasa debe estar entre ${RATE_MIN} y ${RATE_MAX}`;
  return undefined;
}

// Tope opcional: vacío = sin tope; si se escribe, > 0 con 2 decimales.
export function capError(input: string): string | undefined {
  if (input.trim() === '') return undefined;
  const n = parseMoney(input);
  if (n === null) return 'El tope debe ser un número con máximo 2 decimales';
  if (n <= 0) return 'El tope debe ser mayor a 0 (déjalo vacío para no tener tope)';
  return undefined;
}

// Saldo inicial opcional: vacío o ≥ 0 con 2 decimales.
export function initialBalanceError(input: string): string | undefined {
  if (input.trim() === '') return undefined;
  const n = parseMoney(input);
  if (n === null) return 'El saldo inicial debe ser un número con máximo 2 decimales';
  if (n < 0) return 'El saldo inicial no puede ser negativo';
  return undefined;
}

function nameError(input: string): string | undefined {
  if (!input.trim()) return 'El nombre es obligatorio';
  if (input.trim().length > ACCOUNT_NAME_MAX) return `El nombre admite máximo ${ACCOUNT_NAME_MAX} caracteres`;
  return undefined;
}

const clean = <K extends string>(e: Errors<K>): Errors<K> =>
  Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) as Errors<K>;

// ── Crear / editar cuenta ──
export interface AccountFormState {
  name: string;
  type: AccountType;
  initial_balance: string; // solo al crear
  annual_rate: string;
  payment_frequency: PaymentFrequency | '';
  weekdays_only: boolean;
  cap_amount: string;
}
export type AccountField = keyof AccountFormState;

export function accountFormFrom(a?: { name: string; type: AccountType; investment_config: InvestmentConfig | null }): AccountFormState {
  const c = a?.investment_config;
  return {
    name: a?.name ?? '',
    type: a?.type ?? 'cash',
    initial_balance: '',
    annual_rate: c ? String(Number(c.annual_rate)) : '',
    payment_frequency: c?.payment_frequency ?? '',
    weekdays_only: c?.weekdays_only ?? false,
    cap_amount: c?.cap_amount ? String(Number(c.cap_amount)) : '',
  };
}

function investmentErrors(s: AccountFormState): Errors<AccountField> {
  if (s.type !== 'investment') return {};
  return {
    annual_rate: rateError(s.annual_rate),
    payment_frequency: s.payment_frequency ? undefined : 'Elige la frecuencia de pago',
    cap_amount: capError(s.cap_amount),
  };
}

export function validateAccountCreate(s: AccountFormState): Result<CreateAccountRequest, AccountField> {
  const errors = clean<AccountField>({
    name: nameError(s.name),
    initial_balance: initialBalanceError(s.initial_balance),
    ...investmentErrors(s),
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  const body: CreateAccountRequest = { name: s.name.trim(), type: s.type };
  const initial = s.initial_balance.trim() ? parseMoney(s.initial_balance)! : 0;
  if (initial > 0) body.initial_balance = initial;
  if (s.type === 'investment') {
    body.investment_config = {
      annual_rate: parseRate(s.annual_rate)!,
      payment_frequency: s.payment_frequency as PaymentFrequency,
      weekdays_only: s.weekdays_only,
      ...(s.cap_amount.trim() ? { cap_amount: parseMoney(s.cap_amount)! } : {}),
    };
  }
  return { ok: true, value: body };
}

// Edición: solo se envía lo que cambió (el tipo no se puede cambiar). Un body
// vacío significa "sin cambios".
export function validateAccountEdit(
  s: AccountFormState,
  original: { name: string; type: AccountType; investment_config: InvestmentConfig | null },
): Result<UpdateAccountRequest, AccountField> {
  const errors = clean<AccountField>({ name: nameError(s.name), ...investmentErrors({ ...s, type: original.type }) });
  if (Object.keys(errors).length) return { ok: false, errors };
  const body: UpdateAccountRequest = {};
  if (s.name.trim() !== original.name) body.name = s.name.trim();
  const c = original.investment_config;
  if (original.type === 'investment' && c) {
    const inv: NonNullable<UpdateAccountRequest['investment_config']> = {};
    const rate = parseRate(s.annual_rate)!;
    if (rate !== Number(c.annual_rate)) inv.annual_rate = rate;
    if (s.payment_frequency !== c.payment_frequency) inv.payment_frequency = s.payment_frequency as PaymentFrequency;
    if (s.weekdays_only !== c.weekdays_only) inv.weekdays_only = s.weekdays_only;
    const cap = s.cap_amount.trim() ? parseMoney(s.cap_amount)! : null;
    if (cap !== (c.cap_amount === null ? null : Number(c.cap_amount))) inv.cap_amount = cap;
    if (Object.keys(inv).length) body.investment_config = inv;
  }
  return { ok: true, value: body };
}

// ── Rendimiento del excedente (equivalente a sub-config del móvil) ──
export interface SubConfigState {
  annual_rate: string;
  payment_frequency: PaymentFrequency | '';
  weekdays_only: boolean;
}
export type SubConfigField = keyof SubConfigState;

export function validateSubConfig(s: SubConfigState): Result<UpdateInvestmentConfigRequest, SubConfigField> {
  const errors = clean<SubConfigField>({
    annual_rate: rateError(s.annual_rate),
    payment_frequency: s.payment_frequency ? undefined : 'Elige la frecuencia de pago',
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      annual_rate: parseRate(s.annual_rate)!,
      payment_frequency: s.payment_frequency as PaymentFrequency,
      weekdays_only: s.weekdays_only,
    },
  };
}

// "10 % anual · Diaria · solo días hábiles"
export function rateText(rate: string): string {
  return `${Number(rate).toLocaleString('es-MX', { maximumFractionDigits: 4 })} % anual`;
}
export function investmentLine(c: InvestmentConfig): string {
  return [rateText(c.annual_rate), labelOf(FREQUENCY_LABELS, c.payment_frequency), c.weekdays_only ? 'solo días hábiles' : null]
    .filter(Boolean)
    .join(' · ');
}

// ── Periodo del estado de cuenta ──
export type StatementPreset = 'this_month' | 'prev_month' | 'month' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');
const monthStart = (y: number, m: number) => `${y}-${pad(m)}-01`; // m: 1–12
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Devuelve el periodo a exportar o un error para mostrar. `to` posterior a hoy se
// recorta a hoy (el saldo final de hoy es el saldo actual; el servidor hace lo mismo).
export function statementRange(
  preset: StatementPreset,
  today: string,
  opts: { month?: string; year?: string; from?: string; to?: string } = {},
): { ok: true; value: DebitStatementQuery } | { ok: false; error: string } {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const clamp = (q: DebitStatementQuery): DebitStatementQuery => ({ from: q.from, to: q.to > today ? today : q.to });
  switch (preset) {
    case 'this_month':
      return { ok: true, value: { from: monthStart(y, m), to: today } };
    case 'prev_month': {
      const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      return { ok: true, value: { from: monthStart(py, pm), to: monthEnd(py, pm) } };
    }
    case 'month': {
      const my = Number(opts.year);
      const mm = Number(opts.month);
      if (!my || !mm) return { ok: false, error: 'Elige el mes y el año' };
      const from = monthStart(my, mm);
      if (from > today) return { ok: false, error: 'Ese mes todavía no empieza' };
      return { ok: true, value: clamp({ from, to: monthEnd(my, mm) }) };
    }
    case 'custom': {
      if (!opts.from || !DATE_RE.test(opts.from) || !opts.to || !DATE_RE.test(opts.to)) {
        return { ok: false, error: 'Elige la fecha inicial y la final' };
      }
      if (opts.from > opts.to) return { ok: false, error: 'La fecha inicial debe ser anterior o igual a la final' };
      if (opts.from > today) return { ok: false, error: 'El periodo no puede empezar después de hoy' };
      return { ok: true, value: clamp({ from: opts.from, to: opts.to }) };
    }
  }
}
