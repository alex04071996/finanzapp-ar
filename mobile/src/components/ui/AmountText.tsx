import { Text } from 'react-native';
import { formatCurrency } from '@/lib/format';

const SIZE: Record<string, string> = {
  sm: 'text-sm',
  md: 'text-base',
  lg: 'text-2xl',
  xl: 'text-4xl',
};

export function AmountText({
  amount,
  size = 'md',
  positive,
  negative,
}: {
  amount: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  positive?: boolean;
  negative?: boolean;
}) {
  const color = positive
    ? 'text-success'
    : negative
      ? 'text-danger'
      : 'text-gray-900 dark:text-gray-100';
  return (
    <Text className={`font-bold ${SIZE[size]} ${color}`}>
      {formatCurrency(amount)}
    </Text>
  );
}
