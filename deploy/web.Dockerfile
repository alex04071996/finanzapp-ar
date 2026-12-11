# ─────────────────────────────────────────────────────────────
# FinanzApp Web — imagen estática de PRODUCCIÓN (Fase 3d: web nueva)
# Hornea el build de Vite (web/dist) dentro de la imagen de Nginx, con la
# configuración de proxy (/api), SPA, caché y cabeceras de seguridad.
#
# Contexto de build = raíz del worktree del tag. `web/dist` debe existir ANTES
# de construir (lo genera `npm run build -w @finanzapp/web` en el script de
# deploy: dist/ está gitignorado y el worktree no lo trae). Expo web se retiró
# en la Fase 4 (la app móvil es solo Android).
#
# M-2 (Fase 13-2): nginxinc/nginx-unprivileged — ya corre como "nginx" (uid 101,
# sin privilegios) y escucha por omisión en 8080, no 80 (nginx/nginx.conf ya
# está ajustado: sin "user", pid y *_temp_path en /tmp, listen 8080). Alpine
# 3.24, misma versión que api/Dockerfile (node:24-alpine3.24) — fijada
# explícitamente en ambas imágenes para no depender de qué parche traiga hoy
# cada tag flotante "-alpine".
# ─────────────────────────────────────────────────────────────
FROM nginxinc/nginx-unprivileged:1.30-alpine3.24

# apk upgrade (M-2, Fase 13-2): la imagen base trae el snapshot de Alpine del día en que se
# publicó, que se queda atrás de los parches del repo apk real; Trivy (npm run verify) lo
# confirmó con 5 CRITICAL / 28 HIGH ya parcheados en el repo pero no en esta imagen (brotli,
# openssl, libxml2, curl...). La imagen ya corre como "nginx" sin privilegios (USER del propio
# base), así que hay que volver a root para esto y devolver el usuario al salir.
#
# El propio paquete "nginx" queda fijado a 1.30.6-r1 en /etc/apk/world (lo fija la imagen
# base), así que "apk upgrade" NO lo toca: Trivy seguía marcando 4 CRITICAL / 2 HIGH del
# binario de nginx (CVE-2026-113425 y otras) con parche ya disponible (1.30.8-r2) pero sin
# aplicar. Los módulos dinámicos nginx-module-{geoip,image-filter,njs,xslt} son los que
# fijan esa versión exacta (dependen de nginx~1.30.6) y ninguno se usa en nginx/nginx.conf
# (sin load_module); al quitarlos, "apk add --upgrade nginx" puede subir de versión. Esto
# también se lleva ~34 MiB de librerías que sólo esos módulos necesitaban (libgd, freetype,
# X11, geoip db...), de paso reduce la superficie de la imagen.
USER root
RUN apk upgrade --no-cache \
 && apk del nginx-module-geoip nginx-module-image-filter nginx-module-njs nginx-module-xslt \
 && apk add --no-cache --upgrade nginx
USER nginx

COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY web/dist /usr/share/nginx/html
EXPOSE 8080
