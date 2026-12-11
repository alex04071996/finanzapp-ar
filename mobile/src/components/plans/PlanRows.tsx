import { Text, View } from 'react-native';
import type { Plan, PlansSummary } from '@finanzapp/contracts';
import { formatCurrency, formatDate } from '@/lib/format';
import { labelOf } from '@/lib/labelOf';

// Fase 8b-1 — metas en el móvil (solo lectura). Apartados virtuales: el dinero
// no se mueve; "Disponible sin comprometer" = saldo de débito − apartado.

const KIND: Record<string, string> = { saving: 'Ahorro', purchase: 'Compra' };

export function planHint(p: Plan): string {
  const s = p.suggestion;
  if (s.pace === 'reached') return 'Objetivo alcanzado';
  if (s.pace === 'overdue') return `⚠ Atrasada: faltan ${formatCurrency(s.monthly ?? '0')}`;
  if (s.pace === 'on_track') return `${formatCurrency(s.monthly ?? '0')}/mes · ${formatCurrency(s.fortnightly ?? '0')}/quincena`;
  return s.estimated_month ? `Sin fecha · a este ritmo: ${s.estimated_month}` : 'Sin fecha';
}

export function AvailableLine({ summary }: { summary: PlansSummary }) {
  const negative = Number(summary.available_uncommitted) < 0;
  return (
    <View accessible accessibilityLabel={`Disponible sin comprometer ${formatCurrency(summary.available_uncommitted)}`}>
      <Text className="text-xs text-gray-500 dark:text-gray-400">Disponible sin comprometer</Text>
      <Text className={`text-xl font-bold ${negative ? 'text-danger' : 'text-gray-900 dark:text-gray-100'}`}>
        {formatCurrency(summary.available_uncommitted)}
      </Text>
      <Text className="text-xs text-gray-500 dark:text-gray-400">
        Débito {formatCurrency(summary.debit_balance)} − apartado {formatCurrency(summary.reserved)}
      </Text>
      {summary.overcommitted ? (
        <Text className="mt-1 text-xs font-semibold text-warning">⚠ Tus metas apartan más de lo que hay en débito.</Text>
      ) : null}
    </View>
  );
}

export function PlanRow({ p }: { p: Plan }) {
  return (
    <View className="py-2" accessible accessibilityLabel={`${p.name}: ${formatCurrency(p.saved)} de ${formatCurrency(p.target_amount)}, ${p.pct} %`}>
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {p.name}
          <Text className="text-xs font-normal text-gray-500 dark:text-gray-400"> · {labelOf(KIND, p.kind)}</Text>
        </Text>
        <Text className="text-xs font-semibold text-gray-700 dark:text-gray-300">{p.pct} %</Text>
      </View>
      <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
        <View className="h-full bg-primary" style={{ width: `${Math.min(100, p.pct)}%` }} />
      </View>
      <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {formatCurrency(p.saved)} de {formatCurrency(p.target_amount)}
        {p.target_date ? ` · ${formatDate(p.target_date)}` : ''} · {planHint(p)}
      </Text>
    </View>
  );
}
