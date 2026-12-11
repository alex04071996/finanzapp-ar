import type { ReactNode } from 'react';
import { View } from 'react-native';

export function AppCard({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <View
      className={`rounded-2xl border border-gray-100 bg-card p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800 ${className}`}
    >
      {children}
    </View>
  );
}
