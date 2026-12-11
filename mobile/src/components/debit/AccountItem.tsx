import { Text, TouchableOpacity, View } from 'react-native';
import type { DebitAccount } from '@finanzapp/contracts';
import { AppCard } from '@/components/ui/AppCard';
import { AmountText } from '@/components/ui/AmountText';
import { formatCurrency } from '@/lib/format';
import { FREQUENCY_LABELS } from './frequency';
import { labelOf } from '@/lib/labelOf';

export function AccountItem({
  account,
  onPress,
}: {
  account: DebitAccount;
  onPress: () => void;
}) {
  const icon = account.type === 'investment' ? '📈' : '💵';
  const cfg = account.investment_config;
  const sub = account.sub_account;

  return (
    <TouchableOpacity onPress={onPress} className="mb-3" activeOpacity={0.7}>
      <AppCard>
        <View className="flex-row items-center">
          <Text className="mr-3 text-2xl">{icon}</Text>
          <View className="flex-1">
            <Text className="text-base font-bold text-gray-900 dark:text-gray-100">
              {account.name}
            </Text>
            {cfg ? (
              <Text className="text-xs text-gray-500 dark:text-gray-400">
                {Number(cfg.annual_rate)}% anual ·{' '}
                {labelOf(FREQUENCY_LABELS, cfg.payment_frequency)}
              </Text>
            ) : null}
            {sub ? (
              <Text className="mt-0.5 text-xs text-gray-400 dark:text-gray-500">
                Principal: {formatCurrency(account.current_balance)} · Excedente:{' '}
                {formatCurrency(sub.current_balance)}
              </Text>
            ) : null}
          </View>
          <View className="items-end">
            <AmountText amount={account.total_balance} size="md" />
            <Text className="text-2xl text-gray-300 dark:text-gray-600">›</Text>
          </View>
        </View>
      </AppCard>
    </TouchableOpacity>
  );
}
