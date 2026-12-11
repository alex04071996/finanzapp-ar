import { Text, TouchableOpacity, View } from 'react-native';
import type { InvestmentConfig } from '@finanzapp/contracts';
import { AppCard } from '@/components/ui/AppCard';
import { formatCurrency } from '@/lib/format';
import { FREQUENCY_LABELS } from './frequency';
import { labelOf } from '@/lib/labelOf';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between border-t border-gray-100 py-2 dark:border-gray-700">
      <Text className="text-sm text-gray-500 dark:text-gray-300">{label}</Text>
      <Text className="text-sm font-medium text-gray-900 dark:text-gray-100">
        {value}
      </Text>
    </View>
  );
}

export function InvestmentConfigCard({
  config,
  capAmount,
  onEdit,
}: {
  config: InvestmentConfig | null | undefined;
  capAmount?: string | null;
  onEdit: () => void;
}) {
  if (!config) {
    return (
      <AppCard>
        <TouchableOpacity onPress={onEdit}>
          <Text className="text-base font-medium text-accent">
            Configurar rendimiento →
          </Text>
        </TouchableOpacity>
      </AppCard>
    );
  }

  return (
    <AppCard>
      <Row label="Tasa anual" value={`${Number(config.annual_rate)}%`} />
      <Row
        label="Frecuencia"
        value={labelOf(FREQUENCY_LABELS, config.payment_frequency)}
      />
      <Row
        label="Solo días hábiles"
        value={config.weekdays_only ? 'Sí' : 'No'}
      />
      <Row
        label="Tope"
        value={
          capAmount ?? config.cap_amount
            ? formatCurrency((capAmount ?? config.cap_amount) as string)
            : 'Sin tope'
        }
      />
      <TouchableOpacity className="mt-3" onPress={onEdit}>
        <Text className="text-sm font-medium text-accent">
          Editar configuración
        </Text>
      </TouchableOpacity>
    </AppCard>
  );
}
