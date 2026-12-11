import { Text, TouchableOpacity, View } from 'react-native';
import type { CreditCard } from '@finanzapp/contracts';
import { AppCard } from '@/components/ui/AppCard';
import { formatCurrency } from '@/lib/format';

export function CreditCardItem({
  card,
  onPress,
}: {
  card: CreditCard;
  onPress: () => void;
}) {
  const debt = card.current_cycle?.total_charged ?? '0.00';
  const cashback = card.cashback_balance ?? '0.00';
  const debtNum = Number(debt);
  const cbNum = Number(cashback);

  return (
    <TouchableOpacity onPress={onPress} className="mb-3" activeOpacity={0.7}>
      <AppCard>
        <View className="flex-row items-center">
          <View className="flex-1">
            <Text className="text-base font-bold text-gray-900 dark:text-gray-100">
              {card.name}
            </Text>
            <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              Corte: día {card.cut_off_day} · Pago: día {card.payment_due_day}
            </Text>
            <View className="mt-2 flex-row items-center gap-x-4">
              <Text
                className={`text-sm font-semibold ${debtNum > 0 ? 'text-danger' : 'text-gray-400 dark:text-gray-500'}`}
              >
                {formatCurrency(debt)}
              </Text>
              {cbNum > 0 ? (
                <Text className="text-sm font-medium text-success">
                  CB {formatCurrency(cashback)}
                </Text>
              ) : null}
            </View>
          </View>
          <Text className="text-2xl text-gray-300 dark:text-gray-600">›</Text>
        </View>
      </AppCard>
    </TouchableOpacity>
  );
}
