import { Text, View } from 'react-native';
import type { BudgetLine, BudgetStatus } from '@finanzapp/contracts';
import { formatCurrency } from '@/lib/format';
import { categoryLabel } from '@/constants/categories';
import { labelOf } from '@/lib/labelOf';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — barra y estado del presupuesto en el móvil (solo lectura). El
// estado nunca es solo color: texto con símbolo ("⚠ Cerca del límite",
// "⛔ Excedido por $X") y, si se rebasó, la barra lleva borde rojo.
// ─────────────────────────────────────────────────────────────────────────

const STATUS_TEXT: Record<BudgetStatus, string> = {
  none: 'Sin límite',
  ok: '✓ En rango',
  near: '⚠ Cerca del límite',
  reached: '⚠ Al límite',
  over: '⛔ Excedido',
};
const STATUS_CLASS: Record<BudgetStatus, string> = {
  none: 'text-gray-500 dark:text-gray-400',
  ok: 'text-success',
  near: 'text-warning',
  reached: 'text-warning',
  over: 'text-danger',
};
const FILL: Record<BudgetStatus, string> = {
  none: 'bg-gray-400',
  ok: 'bg-primary',
  near: 'bg-warning',
  reached: 'bg-warning',
  over: 'bg-danger',
};

export const budgetKeyName = (k: string) => (k === 'GLOBAL' ? 'Global' : categoryLabel(k === 'NONE' ? null : k));

export function budgetStatusText(l: Pick<BudgetLine, 'status' | 'available'>): string {
  if (l.status === 'over' && l.available !== null) return `⛔ Excedido por ${formatCurrency(String(Math.abs(Number(l.available))))}`;
  return labelOf(STATUS_TEXT, l.status);
}

const pct = (part: number, limit: number) => (limit > 0 ? Math.max(0, Math.min(100, (part / limit) * 100)) : 0);

export function BudgetLineRow({ line }: { line: BudgetLine }) {
  const limit = Number(line.limit ?? 0);
  const spentW = pct(Math.max(0, Number(line.spent)), limit);
  const committedW = Math.min(100 - spentW, pct(Number(line.committed), limit));
  const over = line.status === 'over';
  return (
    <View
      className="py-2"
      accessible
      accessibilityLabel={`${budgetKeyName(line.key)}: ${formatCurrency(line.spent)} de ${formatCurrency(line.limit ?? '0')}, ${line.pct_used ?? 0} %. ${budgetStatusText(line)}`}
    >
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {budgetKeyName(line.key)}
          {line.limit_source === 'month' ? <Text className="text-xs font-normal text-gray-500 dark:text-gray-400"> · ajustado</Text> : null}
        </Text>
        <Text className={`text-xs font-semibold ${STATUS_CLASS[line.status] ?? STATUS_CLASS.none}`}>{budgetStatusText(line)}</Text>
      </View>
      <View className={`mt-1.5 h-2.5 flex-row overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700 ${over ? 'border border-danger' : ''}`}>
        <View className={`h-full ${FILL[line.status] ?? FILL.none}`} style={{ width: `${spentW}%` }} />
        {committedW > 0 ? <View className="h-full bg-gray-400 opacity-60 dark:bg-gray-500" style={{ width: `${committedW}%` }} /> : null}
      </View>
      <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {formatCurrency(line.spent)} de {formatCurrency(line.limit ?? '0')} · {line.pct_used ?? 0} %
        {Number(line.committed) > 0 ? ` · +${formatCurrency(line.committed)} comprometido` : ''}
      </Text>
    </View>
  );
}
