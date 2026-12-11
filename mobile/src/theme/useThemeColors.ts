import { useColorScheme } from 'nativewind';
import { useThemeStore } from '@/stores/theme.store';
import { themeColors, type ThemeColors } from './palette';

/** Fase 12-2 — colores del tema en hex para props que no aceptan clases (p. ej. la barra de pestañas). */
export function useThemeColors(): ThemeColors {
  const { colorScheme } = useColorScheme();
  const accent = useThemeStore((s) => s.accent);
  return themeColors(colorScheme === 'dark' ? 'dark' : 'light', accent);
}
