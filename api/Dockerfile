# ─────────────────────────────────────────────────────────────
# FinanzApp API — Dockerfile de PRODUCCIÓN (multi-stage)
#
# Fase 2: el CONTEXTO de build es la RAÍZ del repo (no ./api), para que
# packages/contracts (contrato de tipos, solo .d.ts) sea visible durante el
# `nest build`. Se replica el layout del repo (/app/api + /app/packages/contracts)
# para que el tsconfig path `../packages/contracts` resuelva igual que en local.
# La imagen final NO crece: el contrato es solo-tipos (no se emite) y el runtime
# solo copia dist/.
#   docker build -f api/Dockerfile -t finanzapp-api:<tag> .   (contexto = raíz)
#
# M-2 (Fase 13-2): Alpine 3.24 fijado explícitamente (node:24-alpine3.24, no el
# flotante "-alpine") — misma versión que deploy/web.Dockerfile
# (nginxinc/nginx-unprivileged:1.30-alpine3.24). Sin esto, cada imagen trae
# silenciosamente la versión de Alpine que tenga ese día el tag flotante, y las
# dos pueden divergir sin que nada lo avise.
# ─────────────────────────────────────────────────────────────

# Stage 1: build
FROM node:24-alpine3.24 AS build
WORKDIR /app/api

# openssl: requerido por Prisma en Alpine para el engine correcto.
# python3/make/g++ (Fase U-1): bcrypt 6 se compila desde el código fuente (musl).
RUN apk add --no-cache openssl python3 make g++

# Instalar dependencias (incluye dev, necesarias para compilar)
COPY api/package*.json ./
RUN npm ci && npm rebuild bcrypt --build-from-source

# Contrato de tipos (solo .d.ts): necesario para el typecheck de `nest build`.
# No aporta runtime; los `import type` se borran al compilar.
COPY packages/contracts /app/packages/contracts

# Generar Prisma Client y compilar
COPY api/prisma ./prisma
RUN npx prisma generate
COPY api/ ./
RUN npm run build

# ─────────────────────────────────────────────────────────────
# Stage 2: dependencias de producción (Fase U-1). bcrypt 6 se COMPILA aquí, con
# la toolchain, para que la imagen final no lleve compiladores.
FROM node:24-alpine3.24 AS deps
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY api/package*.json ./
RUN npm ci --omit=dev && npm rebuild bcrypt --build-from-source

# ─────────────────────────────────────────────────────────────
# Stage 3: runtime
FROM node:24-alpine3.24 AS runtime
WORKDIR /app
ENV NODE_ENV=production

# openssl: requerido en runtime para cargar el engine de Prisma. apk upgrade
# (M-2, Fase 13-2): la imagen base trae el snapshot de Alpine del día en que se
# publicó, que se queda atrás de los parches del repo apk real; Trivy (npm run
# verify) lo confirmó con un HIGH de busybox ya parcheado en el repo pero no en
# la imagen. Se actualiza TODO el sistema de paquetes en el build, no solo
# openssl — no cuesta nada más (misma capa, ya con red) y cierra ese hueco.
RUN apk upgrade --no-cache && apk add --no-cache openssl

# Solo dependencias de producción (con bcrypt ya compilado para musl).
COPY api/package*.json ./
COPY --from=deps /app/node_modules ./node_modules

# Artefactos compilados + Prisma (schema y client generado). Nada de contracts:
# el contrato es solo-tipos y no existe en el bundle compilado.
COPY --from=build /app/api/dist ./dist
COPY --from=build /app/api/prisma ./prisma
COPY --from=build /app/api/node_modules/.prisma ./node_modules/.prisma

# Versión expuesta en GET /api/health. La pasa el script de despliegue
# (--build-arg APP_VERSION=<tag sin v>); sin build-arg → "dev". Se declara al
# final para no invalidar la caché de las capas anteriores entre tags.
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

# M-2 (Fase 13-2): sin privilegios — "node" (uid 1000) ya existe en la imagen base.
# chown ANTES de cambiar de usuario: COPY --from= trae los archivos como root y
# "node" necesita poder leer dist/ y prisma/ (ningún export escribe a disco: los
# xlsx se arman en memoria con exceljs `writeBuffer()` y se transmiten como
# StreamableFile — confirmado en export/workbook.ts — así que no hace falta un
# directorio con permiso de escritura).
RUN chown -R node:node /app
USER node

EXPOSE 3000

# Aplica migraciones pendientes y arranca el servidor
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/seed/main.js && node dist/main.js"]
