// ─────────────────────────────────────────────────────────────────────────
// Fase 13-1 — configuración de build por instancia. app.json trae los valores GENÉRICOS del
// código (applicationId io.finanzapp.app); cada instancia fija los suyos al compilar:
//   FINANZAPP_APP_ID    applicationId de Android (el de un APK ya instalado NO puede cambiar:
//                       con otro, el teléfono lo instala aparte en vez de actualizar encima)
//   FINANZAPP_APP_NAME  nombre visible
// La firma sale de FINANZAPP_UPLOAD_* (plugins/withReleaseSigning.js), fuera del repo.
// ─────────────────────────────────────────────────────────────────────────
const APP_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

module.exports = ({ config }) => {
  const appId = process.env.FINANZAPP_APP_ID || config.android.package;
  if (!APP_ID.test(appId)) throw new Error(`FINANZAPP_APP_ID inválido: ${appId}`);
  return {
    ...config,
    name: process.env.FINANZAPP_APP_NAME || config.name,
    android: { ...config.android, package: appId },
  };
};
