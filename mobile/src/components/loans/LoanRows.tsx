import { Text, View } from 'react-native';
import type { Loan, LoanGiven } from '@finanzapp/contracts';
import { formatCurrency, formatDate } from '@/lib/format';
import { labelOf } from '@/lib/labelOf';

// Fase 9-1 — préstamos recibidos en el móvil (solo lectura).

export const LOAN_KIND: Record<string, string> = {
  personal: 'Personal',
  auto: 'Automotriz',
  mortgage: 'Hipotecario',
  payroll: 'De nómina',
  informal: 'Informal',
};

/** Capital pagado (0–100); una conciliación que sube el saldo no da negativo. */
export function loanProgress(l: Pick<Loan, 'principal' | 'outstanding'>): number {
  const p = Number(l.principal);
  if (p <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((p - Number(l.outstanding)) / p) * 100)));
}

export function LoanRow({ l }: { l: Loan }) {
  const pct = loanProgress(l);
  return (
    <View className="py-2" accessible accessibilityLabel={`${l.lender}: debes ${formatCurrency(l.outstanding)} de ${formatCurrency(l.principal)}`}>
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {l.lender}
          <Text className="text-xs font-normal text-gray-500 dark:text-gray-400"> · {labelOf(LOAN_KIND, l.kind)}</Text>
        </Text>
        <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(l.outstanding)}</Text>
      </View>
      <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
        <View className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </View>
      <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {l.current_payment ? `Cuota ${formatCurrency(l.current_payment)}` : 'Sin pagos pendientes'}
        {l.next_due ? ` · próximo ${formatDate(l.next_due)}` : ''} · {l.payments_made} de {l.payments_made + l.payments_left} pagos
      </Text>
    </View>
  );
}

// ── Fase 9-2 — otorgados ──
export const GIVEN_STATUS: Record<string, string> = { active: 'Por cobrar', collected: 'Cobrado', cancelled: 'Cancelado' };

/** Cobrado (0–100) de un préstamo otorgado. */
export function givenProgress(g: Pick<LoanGiven, 'principal' | 'collected'>): number {
  const p = Number(g.principal);
  if (p <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(g.collected) / p) * 100)));
}

export function givenSummary(g: LoanGiven): string {
  if (g.status === 'collected') return `✓ Cobrado · ${formatCurrency(g.principal)}`;
  if (g.status === 'cancelled') return `Cancelado · no recuperado ${formatCurrency(g.written_off ?? '0')}`;
  return `Te deben ${formatCurrency(g.outstanding)} de ${formatCurrency(g.principal)}`;
}

export function GivenRow({ g }: { g: LoanGiven }) {
  const pct = givenProgress(g);
  return (
    <View className="py-2" accessible accessibilityLabel={`${g.borrower}: ${givenSummary(g)}`}>
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {g.borrower}
          <Text className="text-xs font-normal text-gray-500 dark:text-gray-400"> · {labelOf(GIVEN_STATUS, g.status)}</Text>
        </Text>
        <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(g.status === 'active' ? g.outstanding : g.principal)}</Text>
      </View>
      {g.status === 'active' ? (
        <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
          <View className="h-full bg-primary" style={{ width: `${pct}%` }} />
        </View>
      ) : null}
      <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {givenSummary(g)} · {formatDate(g.date)}
      </Text>
    </View>
  );
}
