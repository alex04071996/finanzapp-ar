/** @type {import('tailwindcss').Config} */
// Fase 12-2: los colores semánticos son variables CSS (`vars()` de NativeWind en la raíz,
// según modo y acento: src/theme/palette.ts). global.css trae los valores por omisión
// (claro + índigo) para lo que se pinte antes de la raíz.
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

module.exports = {
  darkMode: 'class',
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        primary: v('primary'), // relleno de acento (botones, bordes, pestaña activa)
        'on-primary': v('on-primary'), // texto sobre bg-primary
        accent: v('accent'), // acento como TEXTO (enlaces, montos de acento)
        success: v('success'), // texto, puntos y barras (cambia con el modo)
        danger: v('danger'),
        warning: v('warning'),
        'success-fill': v('success-fill'), // relleno con texto blanco
        'danger-fill': v('danger-fill'),
        'warning-fill': v('warning-fill'),
        control: v('control'), // 12-3: borde de inputs y opciones (≥ 3:1)
        surface: '#f9fafb',
        card: '#ffffff',
      },
    },
  },
  plugins: [],
};
