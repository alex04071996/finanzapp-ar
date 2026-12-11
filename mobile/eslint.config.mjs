// Fase 8a-2 — lint OBLIGATORIO de hooks (ARCHITECTURE §7): solo las reglas de
// eslint-plugin-react-hooks; el estilo y los tipos los cubren tsc y las pruebas.
//  - rules-of-hooks: error (un hook tras un `return` cerraba el APK: Fix C1).
//  - exhaustive-deps: advertencia (se revisa caso por caso).
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['android/**', 'ios/**', 'node_modules/**', '.expo/**', 'dist/**'] },
  {
    files: ['app/**/*.{ts,tsx}', 'src/**/*.{ts,tsx}'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
];
