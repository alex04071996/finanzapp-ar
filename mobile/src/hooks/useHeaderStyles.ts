import { useColorScheme } from 'nativewind';

export function useHeaderStyles() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';

  return {
    headerStyle: {
      backgroundColor: isDark ? '#1f2937' : '#ffffff',
    },
    headerTitleStyle: {
      color: isDark ? '#f9fafb' : '#111827',
      fontWeight: '600' as const,
      fontSize: 17,
    },
    headerTintColor: isDark ? '#f9fafb' : '#111827',
    headerShadowVisible: false,
    headerBackgroundContainerStyle: isDark
      ? { borderBottomColor: '#374151', borderBottomWidth: 0.5 }
      : { borderBottomColor: '#e5e7eb', borderBottomWidth: 0.5 },
  };
}
