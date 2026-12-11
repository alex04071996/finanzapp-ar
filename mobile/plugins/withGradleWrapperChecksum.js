// Config plugin (Fase Expo 58): fija el SHA-256 oficial de la distribución de Gradle
// en android/gradle/wrapper/gradle-wrapper.properties (`distributionSha256Sum`), así el
// wrapper verifica el zip descargado. `expo prebuild --clean` regenera android/, por eso
// vive aquí y no a mano.
//
// El hash es el publicado por Gradle (services.gradle.org → downloads.gradle.org,
// `gradle-<versión>-bin.zip.sha256`). Si la plantilla de Expo cambia de versión de
// Gradle, el build FALLA con un mensaje claro hasta actualizar PINNED (versión + hash).

const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

const PINNED = {
  version: '9.4.1',
  sha256: '2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb',
};

function pinChecksum(contents) {
  const m = /distributionUrl=.*gradle-([0-9.]+)-(bin|all)\.zip/.exec(contents);
  if (!m) throw new Error('[withGradleWrapperChecksum] No se encontró distributionUrl en gradle-wrapper.properties');
  if (m[1] !== PINNED.version || m[2] !== 'bin') {
    throw new Error(
      `[withGradleWrapperChecksum] La plantilla usa Gradle ${m[1]}-${m[2]} y el hash fijado es de ${PINNED.version}-bin. ` +
        'Actualiza PINNED con el SHA-256 oficial (https://services.gradle.org/distributions/).',
    );
  }
  const line = `distributionSha256Sum=${PINNED.sha256}`;
  if (/^distributionSha256Sum=.*$/m.test(contents)) return contents.replace(/^distributionSha256Sum=.*$/m, line);
  return contents.replace(/^(distributionUrl=.*)$/m, `$1\n${line}`);
}

module.exports = function withGradleWrapperChecksum(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
      fs.writeFileSync(file, pinChecksum(fs.readFileSync(file, 'utf8')));
      return cfg;
    },
  ]);
};

module.exports.pinChecksum = pinChecksum;
module.exports.PINNED = PINNED;
