module.exports = function (api) {
  api.cache(true);
  return {
    // NativeWind v4: jsxImportSource + el preset 'nativewind/babel'
    // (no es un plugin en v4). El procesado de CSS lo hace metro.config.js.
    presets: [
      ['babel-preset-expo', { jsxImportSource: 'nativewind' }],
      'nativewind/babel',
    ],
  };
};
