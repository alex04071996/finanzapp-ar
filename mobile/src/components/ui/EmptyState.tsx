import { Text, TouchableOpacity, View } from 'react-native';

export function EmptyState({
  icon,
  title,
  subtitle,
  action,
}: {
  icon: string;
  title: string;
  subtitle?: string;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View className="flex-1 items-center justify-center bg-surface px-8 py-16 dark:bg-gray-900">
      <Text className="text-5xl">{icon}</Text>
      <Text className="mt-4 text-lg font-semibold text-gray-900 dark:text-gray-100">
        {title}
      </Text>
      {subtitle ? (
        <Text className="mt-1 text-center text-gray-500 dark:text-gray-400">
          {subtitle}
        </Text>
      ) : null}
      {action ? (
        <TouchableOpacity
          className="mt-6 rounded-lg bg-primary px-6 py-3"
          onPress={action.onPress}
        >
          <Text className="font-semibold text-on-primary">{action.label}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
