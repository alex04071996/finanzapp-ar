import { Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { CreditAdjustment, CreditAdjustmentReason } from '@finanzapp/contracts';
import { creditApi } from '@/api/endpoints/credit';
import { formatCurrency, formatDate } from '@/lib/format';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { labelOf } from '@/lib/labelOf';

// Fase 5 — ajustes de conciliación con el banco en la lista del ciclo (como la
// web): cargo (sube la deuda, −) o abono (+), con su motivo. Un abono puede
// aplicarse al ciclo anterior (previous_cycle_id) además del abierto.
const REASON_LABELS: Record<CreditAdjustmentReason, string> = {
  interest: 'Intereses',
  fee: 'Comisión',
  tax: 'IVA',
  bonus: 'Bonificación',
  other: 'Otro',
};

// Monto del ajuste que corresponde a este ciclo, con signo (− cargo, + abono).
export function adjustmentForCycle(a: CreditAdjustment, cycleId: string): number | null {
  if (a.kind === 'charge') return a.cycle_id === cycleId ? -Number(a.amount) : null;
  if (a.cycle_id === cycleId && Number(a.applied_current) > 0) return Number(a.applied_current);
  if (a.previous_cycle_id === cycleId && Number(a.applied_previous) > 0) return Number(a.applied_previous);
  return null;
}

export function CycleAdjustments({ cardId, cycleId }: { cardId: string; cycleId: string }) {
  const q = useQuery({
    queryKey: ['credit', 'cards', cardId, 'adjustments'],
    queryFn: () => creditApi.getAdjustments(cardId),
  });
  const rows = (q.data ?? [])
    .map((a) => ({ a, amount: adjustmentForCycle(a, cycleId) }))
    .filter((r): r is { a: CreditAdjustment; amount: number } => r.amount !== null);
  if (rows.length === 0) return null;

  return (
    <View>
      <SectionHeader title="Ajustes con el banco" />
      <View className="overflow-hidden rounded-2xl border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
        {rows.map(({ a, amount }, i) => (
          <View
            key={a.id}
            className={`flex-row items-center justify-between gap-3 px-4 py-3 ${i < rows.length - 1 ? 'border-b border-gray-100 dark:border-gray-700' : ''}`}
          >
            <View className="flex-1">
              <Text className="text-base text-gray-900 dark:text-gray-100">
                Ajuste con el banco · {labelOf(REASON_LABELS, a.reason, 'Otro')}
              </Text>
              <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                {formatDate(a.adjustment_date)} · {a.kind === 'charge' ? 'Cargo' : 'Abono'}
                {a.note ? ` · ${a.note}` : ''}
              </Text>
            </View>
            <Text
              className={`text-base font-semibold ${amount > 0 ? 'text-success' : 'text-gray-900 dark:text-gray-100'}`}
              accessibilityLabel={`${amount > 0 ? 'Abono' : 'Cargo'} de ${formatCurrency(String(Math.abs(amount)))}`}
            >
              {amount > 0 ? '+' : '−'}
              {formatCurrency(String(Math.abs(amount)))}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
