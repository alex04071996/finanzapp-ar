import { Text, TouchableOpacity, View } from 'react-native';
import { UNCATEGORIZED_LABEL } from '@/constants/categories';

// Fase 7a-1 — selector de categoría en chips (el patrón de la compra con
// tarjeta), compartido por crédito y débito. "Sin categoría" = null. Las
// opciones son constantes locales (@finanzapp/labels): funcionan sin conexión.
export function CategoryChips<T extends string>({
  options,
  value,
  onChange,
  label = 'Categoría',
}: {
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (v: T | null) => void;
  label?: string;
}) {
  const chip = (selected: boolean) =>
    `rounded-lg border px-3 py-2 ${selected ? 'border-primary bg-primary' : 'border-control bg-white dark:bg-gray-700'}`;
  const text = (selected: boolean) => `text-sm font-medium ${selected ? 'text-on-primary' : 'text-gray-700 dark:text-gray-300'}`;
  return (
    <>
      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">{label}</Text>
      <View className="mb-4 flex-row flex-wrap gap-2" accessibilityRole="radiogroup" accessibilityLabel={label}>
        <TouchableOpacity
          onPress={() => onChange(null)}
          className={chip(value === null)}
          accessibilityRole="radio"
          accessibilityState={{ selected: value === null }}
        >
          <Text className={text(value === null)}>{UNCATEGORIZED_LABEL}</Text>
        </TouchableOpacity>
        {options.map((o) => (
          <TouchableOpacity
            key={o.value}
            onPress={() => onChange(o.value)}
            className={chip(value === o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: value === o.value }}
          >
            <Text className={text(value === o.value)}>{o.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </>
  );
}
