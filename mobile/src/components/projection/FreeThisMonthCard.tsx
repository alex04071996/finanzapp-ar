import { Text, View } from 'react-native';
import type { ProjectionResponse } from '@finanzapp/contracts';
import { AppCard } from '@/components/ui/AppCard';
import { formatCurrency } from '@/lib/format';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — "Libre estimado este mes" en el Inicio (solo lectura). Las
// definiciones viven en el backend: ingresos promedio − gasto variable − fijos −
// cuotas − aportaciones. Con colchón, avisa si algún mes próximo queda debajo.
// ─────────────────────────────────────────────────────────────────────────

function Line({ label, value, minus }: { label: string; value: string; minus?: boolean }) {
  return (
    <View className="flex-row justify-between py-0.5">
      <Text className="text-xs text-gray-600 dark:text-gray-300">{label}</Text>
      <Text className="text-xs text-gray-800 dark:text-gray-200">
        {minus && Number(value) > 0 ? '−' : ''}
        {formatCurrency(value)}
      </Text>
    </View>
  );
}

export function FreeThisMonthCard({ p }: { p: ProjectionResponse }) {
  const c = p.current;
  const negative = Number(c.free_after) < 0;
  const income = (Number(c.income) + Number(c.yields)).toFixed(2);
  return (
    <AppCard className="mb-4">
      <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">Libre estimado este mes</Text>
      <Text
        className={`mt-1 text-2xl font-bold ${negative ? 'text-danger' : 'text-gray-900 dark:text-gray-100'}`}
        accessibilityLabel={`Libre estimado este mes ${formatCurrency(c.free_after)}`}
      >
        {formatCurrency(c.free_after)}
      </Text>
      <View className="mt-2">
        <Line label="Ingresos promedio" value={income} />
        <Line label="Gasto variable" value={c.variable_expense} minus />
        <Line label={Number(c.fixed_estimated) > 0 ? 'Fijos y servicios (incluye estimado)' : 'Fijos y servicios'} value={c.fixed} minus />
        <Line label="Cuotas a meses" value={c.installments} minus />
        <Line label="Aportaciones a metas" value={c.contributions} minus />
      </View>
      {!p.basis.complete ? (
        <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Con menos de 3 meses completos de datos.</Text>
      ) : null}
      {p.below_cushion_months.length > 0 ? (
        <Text className="mt-1 text-xs font-semibold text-warning">
          ⚠ {p.below_cushion_months.length} de los próximos {p.horizon} meses quedarían bajo tu colchón.
        </Text>
      ) : null}
      <Text className="mt-1 text-xs text-gray-400 dark:text-gray-500">Detalle y simulador en la web (Proyección).</Text>
    </AppCard>
  );
}
