import { Text, TouchableOpacity, View } from 'react-native';

export function SectionHeader({
  title,
  action,
}: {
  title: string;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View className="mb-2 mt-5 flex-row items-center justify-between px-1">
      <Text className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {title}
      </Text>
      {action ? (
        <TouchableOpacity onPress={action.onPress}>
          <Text className="text-sm font-medium text-accent">
            {action.label}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
