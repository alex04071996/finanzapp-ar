// Jest (Fase Expo 58): NativeWind decide web/nativo con NATIVEWIND_OS (Metro lo fija en la
// app; `nativewind/test` también). Sin él, el preset compila como web (sin darkMode class).
process.env.NATIVEWIND_OS = 'android';
