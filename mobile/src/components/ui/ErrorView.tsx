import { Text, TouchableOpacity, View } from 'react-native';

export function ErrorView({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <View className="flex-1 items-center justify-center bg-surface px-8 dark:bg-gray-900">
      <Text className="text-4xl">⚠️</Text>
      <Text className="mt-3 text-center text-gray-700 dark:text-gray-300">
        {message}
      </Text>
      {onRetry ? (
        <TouchableOpacity
          className="mt-6 rounded-lg bg-primary px-6 py-3"
          onPress={onRetry}
        >
          <Text className="font-semibold text-on-primary">Reintentar</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
