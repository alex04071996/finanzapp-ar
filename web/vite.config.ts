import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Dev server de la web nueva (Fase 3a):
// - 0.0.0.0:5173 → accesible desde la LAN (http://<ip-de-dev>:5173).
// - Proxy /api → API dev (3001): MISMO ORIGEN para el navegador → sin CORS, y la
//   cookie HttpOnly del refresh (path /api/auth) queda ligada a este origen.
// - xfwd: añade X-Forwarded-For para que el rate limit por IP (trust proxy 1)
//   vea la IP real del cliente y no la del proxy.
const API_DEV = process.env.API_DEV_URL ?? 'http://localhost:3001';

export default defineConfig({
  // El plugin del router DEBE ir antes que @vitejs/plugin-react (doc oficial).
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Fase 7a-1: etiquetas compartidas con el móvil (TS en el repo, sin build).
      '@finanzapp/labels': fileURLToPath(new URL('../packages/labels/src/index.ts', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: API_DEV, xfwd: true } },
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: API_DEV, xfwd: true } },
  },
});
