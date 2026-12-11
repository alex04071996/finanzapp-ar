// Config plugin (Fase 5): oculta el contenido de FinanzApp en la vista de
// "apps recientes" SIN bloquear las capturas de pantalla del usuario.
//
// Activity.setRecentsScreenshotEnabled(false) (API 33, Android 13+) indica al
// sistema que no tome la miniatura de recientes de esta actividad; a diferencia
// de FLAG_SECURE (lo único que ofrece expo-screen-capture en Android), no impide
// las capturas ni grabaciones que hace el usuario. En Android < 13 la app tapa
// el contenido al pasar a segundo plano (PrivacyCover, mejor esfuerzo).
//
// Se inyecta en MainActivity.onCreate tras super.onCreate (no se edita android/ a
// mano: android/ se regenera con `expo prebuild`). Idempotente.

const { withMainActivity } = require('@expo/config-plugins');

const MARKER = '// FinanzApp: sin miniatura en recientes';
const SNIPPET = `
    ${MARKER} (no bloquea capturas de pantalla).
    if (Build.VERSION.SDK_INT >= 33) {
      setRecentsScreenshotEnabled(false)
    }`;

module.exports = function withRecentsProtection(config) {
  return withMainActivity(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (cfg.modResults.language !== 'kt') {
      throw new Error('withRecentsProtection: se esperaba MainActivity en Kotlin');
    }
    if (!src.includes(MARKER)) {
      const anchor = /super\.onCreate\((null|savedInstanceState)\)/;
      if (!anchor.test(src)) {
        throw new Error('withRecentsProtection: no se encontró super.onCreate en MainActivity');
      }
      src = src.replace(anchor, (m) => `${m}${SNIPPET}`);
      if (!/^import android\.os\.Build$/m.test(src)) {
        src = src.replace(/^(package [^\n]+\n)/, '$1\nimport android.os.Build\n');
      }
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
