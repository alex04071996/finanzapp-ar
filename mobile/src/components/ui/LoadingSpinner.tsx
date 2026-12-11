import { ActivityIndicator, Text, View } from 'react-native';

export function LoadingSpinner({ message }: { message?: string }) {
  return (
    <View className="flex-1 items-center justify-center bg-surface dark:bg-gray-900">
      <ActivityIndicator size="large" className="text-primary" />
      {message ? (
        <Text className="mt-3 text-gray-500 dark:text-gray-300">{message}</Text>
      ) : null}
    </View>
  );
}
