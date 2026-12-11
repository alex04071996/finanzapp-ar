// Fase Expo 58 — Jest SOLO para pruebas de render con React Native real (preset del
// SDK) y NativeWind (`nativewind/test` compila las clases con nuestro tailwind.config).
// El resto de las pruebas del móvil sigue en vitest (`npm test`). Archivos: *.jest.tsx.
module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/src/**/*.jest.tsx'],
  setupFiles: ['<rootDir>/src/__jest__/setup.js'],
  // Patrón de jest-expo + nativewind y react-native-css-interop (publican JSX en dist/) +
  // standard-navigation (ESM; lo usa expo-router 58).
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|nativewind|react-native-css-interop|standard-navigation)',
  ],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    // SDK 58: expo-modules-core vive anidado en expo/ (jest-expo lo pide en la raíz).
    '^expo-modules-core$': '<rootDir>/node_modules/expo/node_modules/expo-modules-core',
    '^expo-modules-core/(.*)$': '<rootDir>/node_modules/expo/node_modules/expo-modules-core/$1',
  },
};
