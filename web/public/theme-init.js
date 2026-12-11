/*
 * FinanzApp — tema resuelto ANTES de pintar (sin destello). Fase 12-2: servido como
 * archivo propio (CSP `script-src 'self'`, sin hash ni 'unsafe-inline'); va en <head>
 * antes del CSS y del bundle. Lee la CACHÉ local de la preferencia del servidor:
 *   localStorage['fz-theme']  = 'light' | 'dark' | 'system'
 *   localStorage['fz-accent'] = un ThemeAccent
 * THEME_SCHEMES y ACCENTS se mantienen en sync con THEMES y ACCENTS de
 * src/lib/theme.ts (lo verifica src/lib/theme.test.ts).
 */
(function () {
  var THEME_SCHEMES = { light: 'light', dark: 'dark' };
  var ACCENTS = ['indigo', 'blue', 'sky', 'cyan', 'teal', 'emerald', 'violet', 'fuchsia', 'rose', 'orange', 'amber', 'graphite'];
  var pref = 'system';
  var accent = 'indigo';
  try {
    pref = localStorage.getItem('fz-theme') || 'system';
    accent = localStorage.getItem('fz-accent') || 'indigo';
  } catch (e) {}
  var theme =
    pref !== 'system' && Object.prototype.hasOwnProperty.call(THEME_SCHEMES, pref)
      ? pref
      : window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  var root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-scheme', THEME_SCHEMES[theme]);
  root.setAttribute('data-accent', ACCENTS.indexOf(accent) >= 0 ? accent : 'indigo');
})();
