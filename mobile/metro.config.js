const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);

// Fase 2 (monorepo): el contrato de tipos vive fuera de mobile/ en
// packages/contracts. Es SOLO tipos (todo import es `import type`, que se borra
// en el bundling), así que Metro no lo resuelve en runtime; se añade a
// watchFolders solo para que el HMR reaccione al editar el contrato en dev.
config.watchFolders = [
  __dirname,
  path.resolve(__dirname, '../packages/contracts'),
];

// NativeWind v4: procesa global.css y habilita className en RN.
module.exports = withNativeWind(config, { input: './global.css' });
