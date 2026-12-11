// Config plugin: firma de release reproducible.
//
// Inyecta en android/app/build.gradle un `signingConfigs.release` que lee las
// credenciales desde las gradle properties del usuario (~/.gradle/gradle.properties):
//   FINANZAPP_UPLOAD_STORE_FILE / _KEY_ALIAS / _STORE_PASSWORD / _KEY_PASSWORD
// y hace que `buildTypes.release` las use. Si falta cualquiera de las 4, el build
// FALLA con un mensaje claro (nunca cae en silencio a la firma debug).
//
// El keystore y las contraseñas NUNCA viven en el repo; solo los nombres de las
// propiedades. La instancia los define fuera del repo (p. ej. gradle.properties).

const { withAppBuildGradle } = require('@expo/config-plugins');

const REQUIRED = [
  'FINANZAPP_UPLOAD_STORE_FILE',
  'FINANZAPP_UPLOAD_KEY_ALIAS',
  'FINANZAPP_UPLOAD_STORE_PASSWORD',
  'FINANZAPP_UPLOAD_KEY_PASSWORD',
];

// 1) Añade el bloque signingConfigs.release (con guardia de propiedades faltantes).
function addReleaseSigningConfig(contents) {
  if (contents.includes('signingConfigs.release') || /release\s*\{[\s\S]*?storeFile file\(FINANZAPP_UPLOAD_STORE_FILE\)/.test(contents)) {
    return contents; // idempotente
  }
  const marker = /signingConfigs\s*\{/;
  if (!marker.test(contents)) {
    throw new Error('[withReleaseSigning] No se encontró el bloque `signingConfigs {` en app/build.gradle');
  }
  const guard = REQUIRED.map((p) => `!project.hasProperty('${p}')`).join('\n                    || ');
  const block = `signingConfigs {
        release {
            if (${guard}) {
                throw new GradleException("[FinanzApp] Faltan las propiedades de firma FINANZAPP_UPLOAD_* en ~/.gradle/gradle.properties. El release NO se firma con debug. Abortando.")
            }
            storeFile file(FINANZAPP_UPLOAD_STORE_FILE)
            storePassword FINANZAPP_UPLOAD_STORE_PASSWORD
            keyAlias FINANZAPP_UPLOAD_KEY_ALIAS
            keyPassword FINANZAPP_UPLOAD_KEY_PASSWORD
        }`;
  return contents.replace(marker, block);
}

// 2) En el buildType release, cambia `signingConfig signingConfigs.debug`
//    (default de Expo) por `signingConfig signingConfigs.release`. Solo toca el
//    de release gracias al ancla `release {` posterior al bloque debug.
function useReleaseSigningInReleaseBuildType(contents) {
  const re = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;
  if (/release\s*\{[\s\S]*?signingConfig\s+signingConfigs\.release/.test(contents)) {
    return contents; // idempotente
  }
  if (!re.test(contents)) {
    throw new Error('[withReleaseSigning] No se encontró `release { ... signingConfig signingConfigs.debug }` en buildTypes');
  }
  return contents.replace(re, '$1signingConfig signingConfigs.release');
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('[withReleaseSigning] Se esperaba build.gradle en Groovy');
    }
    let c = cfg.modResults.contents;
    c = addReleaseSigningConfig(c);
    c = useReleaseSigningInReleaseBuildType(c);
    cfg.modResults.contents = c;
    return cfg;
  });
};
