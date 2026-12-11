import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Fase 6-2: pruebas del offline (motor, esquema, selectores) en Node, sin React
// Native. vitest viene del workspace raíz (no es dependencia del móvil).
// Fix C1: pruebas de render en jsdom (`// @vitest-environment jsdom` en el
// archivo) con `react-native` sustituido por src/test/react-native-shim.tsx.
const src = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^react-native$/, replacement: `${src}/test/react-native-shim.tsx` },
      { find: /^@\//, replacement: `${src}/` },
    ],
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'node',
  },
});
