import { Text, TouchableOpacity, View } from 'react-native';
import type { CreditTransaction } from '@finanzapp/contracts';
import { formatCurrency, formatDate } from '@/lib/format';
import { categoryLabel } from '@/constants/categories';

export function TransactionItem({
  transaction,
  onPress,
}: {
  transaction: CreditTransaction;
  onPress?: () => void;
}) {
  const t = transaction;
  const installmentLabel =
    t.is_installment && t.total_installments && t.installments_remaining !== null
      ? `Mes ${Math.min(
          t.total_installments - (t.installments_remaining ?? 0) + 1,
          t.total_installments,
        )}/${t.total_installments}`
      : null;

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={!onPress}
      activeOpacity={0.7}
      className="flex-row items-center border-b border-gray-100 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800"
    >
      <View className="flex-1 pr-3">
        <Text className="text-base text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {t.description}
        </Text>
        {t.category ? (
          <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400" numberOfLines={1}>
            {categoryLabel(t.category)}
          </Text>
        ) : null}
        <View className="mt-1 flex-row items-center gap-x-2">
          <Text className="text-xs text-gray-400 dark:text-gray-500">
            {formatDate(t.transaction_date)}
          </Text>
          {installmentLabel ? (
            <View className="rounded bg-gray-100 px-1.5 py-0.5 dark:bg-gray-700">
              <Text className="text-[10px] font-medium text-gray-600 dark:text-gray-400">
                {installmentLabel}
              </Text>
            </View>
          ) : null}
          {t.has_cashback ? (
            <View className="rounded bg-green-100 px-1.5 py-0.5 dark:bg-green-900">
              <Text className="text-[10px] font-medium text-success">
                CB {Number(t.cashback_percentage)}%
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
        {formatCurrency(t.amount)}
      </Text>
    </TouchableOpacity>
  );
}
