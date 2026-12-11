// Fase 12-3 — tipos del matcher `toHaveStyle` que registra react-native-css-interop/test en
// tiempo de ejecución, para el `expect` de @jest/globals (tsconfig.test.json revisa las pruebas).
import 'expect';

declare module 'expect' {
  interface Matchers<R extends void | Promise<void>, T = unknown> {
    toHaveStyle(style?: object | object[]): R;
  }
}
