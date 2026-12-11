import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from '@jest/globals';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import { act, colorScheme, render, resetData, screen, setupAllComponents } from 'react-native-css-interop/test';
const { cssToReactNativeRuntimeOptions } = require('nativewind/dist/metro/common');
import { View } from 'react-native';
import { vars } from 'react-native-css-interop';
import { EmptyState } from '@/components/ui/EmptyState';
import { themeVars } from '@/theme/palette';

// ─────────────────────────────────────────────────────────────────────────
// Fase Expo 58 — NativeWind 4 con React Native 0.88 REAL (preset jest-expo): un
// componente de la app se renderiza y sus clases de Tailwind se vuelven estilos de RN.
// Mismo flujo que `nativewind/test` (Tailwind → CSS → css-interop), pero con NUESTRO
// tailwind.config.js (tema propio) y el archivo real del componente como contenido;
// sin `@tailwindcss/container-queries` (dependencia de `nativewind/test` que no usamos).
// ─────────────────────────────────────────────────────────────────────────

const config = require('../../tailwind.config.js');
const ROOT = join(__dirname, '..', '..');

async function compile(files: string[]): Promise<string> {
  const content = files.map((f) => ({ raw: readFileSync(join(ROOT, f), 'utf8'), extension: 'tsx' }));
  // global.css real: directivas de Tailwind + valores por omisión de los colores del tema (12-2).
  const { css } = await postcss([tailwind({ ...config, content })]).process(readFileSync(join(ROOT, 'global.css'), 'utf8'), { from: undefined });
  return css;
}

beforeEach(() => {
  resetData();
  setupAllComponents();
});

describe('NativeWind 4 + RN 0.88', () => {
  const props = { icon: '✅', title: 'Nada por confirmar', subtitle: 'Todo al día', action: { label: 'Ver', onPress: () => {} } };

  it('EmptyState: clases de Tailwind (tema propio incluido) → estilos de RN, en claro y en oscuro', async () => {
    const css = await compile(['src/components/ui/EmptyState.tsx']);
    await render(<EmptyState {...props} />, { css, cssOptions: cssToReactNativeRuntimeOptions });
    // El render reinicia el esquema: se fija ya montado (darkMode "class", como la app).
    await act(async () => colorScheme.set('light'));
    // rem = 14 en nativo (NativeWind): text-lg = 1.125rem = 15.75.
    expect(screen.getByText('Nada por confirmar')).toHaveStyle({ fontSize: 15.75, fontWeight: '600', color: '#111827' });
    expect(screen.getByText('Todo al día')).toHaveStyle({ textAlign: 'center', color: '#6b7280' });
    expect(screen.getByText('Ver')).toHaveStyle({ color: 'rgba(255, 255, 255, 1)', fontWeight: '600' });
    // Tema propio: bg-surface = #f9fafb; bg-primary = variable del acento (por omisión índigo).
    expect(screen.getByText('✅').parent).toHaveStyle({ backgroundColor: '#f9fafb' });
    expect(screen.getByText('Ver').parent).toHaveStyle({ backgroundColor: 'rgba(91, 91, 214, 1)' });

    await act(async () => colorScheme.set('dark'));
    expect(screen.getByText('Nada por confirmar')).toHaveStyle({ color: '#f3f4f6' });
    expect(screen.getByText('✅').parent).toHaveStyle({ backgroundColor: '#111827' });
  });

  // Fase 12-2 — modo + acento: la raíz de la app pone las variables (vars) y TODO lo que usa
  // bg-primary / text-on-primary toma el acento elegido, con su texto legible en oscuro.
  it('las variables del tema en la raíz cambian el acento (oscuro + turquesa: relleno claro, texto oscuro)', async () => {
    const css = await compile(['src/components/ui/EmptyState.tsx']);
    await render(
      <View style={vars(themeVars('dark', 'teal'))}>
        <EmptyState {...props} />
      </View>,
      { css, cssOptions: cssToReactNativeRuntimeOptions },
    );
    await act(async () => colorScheme.set('dark'));
    expect(screen.getByText('Ver').parent).toHaveStyle({ backgroundColor: 'rgba(45, 212, 191, 1)' });
    expect(screen.getByText('Ver')).toHaveStyle({ color: 'rgba(13, 18, 24, 1)' });
  });
});
