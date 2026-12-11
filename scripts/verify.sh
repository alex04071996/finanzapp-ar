#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────
# FinanzApp — verificación obligatoria (Fase 12-3): `npm run verify` en la raíz.
# Corre EXACTAMENTE las revisiones de tipos del build de las imágenes (web: `npm run
# typecheck` = app + pruebas + node, el mismo comando de `npm run build`; API:
# `tsconfig.build.json`, el de `nest build`) más las de las pruebas, todas las pruebas y el
# lint. Se detiene en el primer fallo. El script de despliegue la ejecuta antes de construir.
# La v1.26.0 falló en el build por correr en local solo `tsc -p tsconfig.json` (sin pruebas).
#
# API: dentro del contenedor de dev (`API_CONTAINER`, por omisión finanzapp_api), que monta
# api/src y packages/contracts del repo y tiene la BD de dev (pruebas *.db.spec).
# ─────────────────────────────────────────────────────────────────────────
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
API_CONTAINER="${API_CONTAINER:-finanzapp_api}"
STEPS=()
START=$SECONDS

# Fase 13-2 (blindaje post-incidente, apagón del CT de dev por presión de memoria):
# nada de esto corre en paralelo (cada `step`/`heavy` espera al anterior, de arriba a
# abajo); antes de cada paso pesado se exige una RAM disponible mínima y se detiene con
# un mensaje claro si no alcanza, en vez de arrancar un build/prueba que podría tronar
# el CT a medias.
require_ram_mb() {
  local need="$1" name="$2"
  local avail
  avail="$(free -m | awk '/^Mem:/{print $7}')"
  if [ "$avail" -lt "$need" ]; then
    echo "verify: ABORTADO antes de «$name» — RAM disponible ${avail} MB < ${need} MB requeridos." >&2
    free -m >&2
    exit 1
  fi
}

step() {
  local name="$1"; shift
  local t=$SECONDS
  echo "==> $name"
  if "$@"; then
    STEPS+=("OK    $name ($((SECONDS - t)) s)")
  else
    STEPS+=("FALLA $name")
    printf '%s\n' "${STEPS[@]}"
    echo "verify: FALLÓ en «$name»" >&2
    exit 1
  fi
}

# Paso pesado fuera de Docker (no tiene los --memory/--cpus de `docker build`/`docker
# run`): corre en su propio cgroup vía systemd-run, con el mismo patrón que ya usa
# build-apk.sh, para que un OOM lo mate a ÉL solo y no arrastre al resto del CT.
heavy() {
  local name="$1" mem="$2"; shift 2
  require_ram_mb "$mem" "$name"
  local t=$SECONDS
  echo "==> $name (systemd-run, MemoryMax=${mem}M)"
  if systemd-run --scope -p MemoryMax="${mem}M" -p MemorySwapMax=0 --collect -- "$@"; then
    STEPS+=("OK    $name ($((SECONDS - t)) s)")
  else
    STEPS+=("FALLA $name")
    printf '%s\n' "${STEPS[@]}"
    echo "verify: FALLÓ en «$name»" >&2
    exit 1
  fi
}

api() { docker exec "$API_CONTAINER" sh -c "cd /app && $1"; }

cd "$REPO"
# Contrato y etiquetas (workspaces).
step "contracts: tsc" npm run -s typecheck -w @finanzapp/contracts
step "labels: tsc" npm run -s typecheck -w @finanzapp/labels
# Web: mismo typecheck que `npm run build -w @finanzapp/web` (imagen web).
step "web: typecheck (app + pruebas + node)" npm run -s typecheck -w @finanzapp/web
step "web: check:contracts" npm run -s check:contracts -w @finanzapp/web
step "web: lint" npm run -s lint -w @finanzapp/web
heavy "web: pruebas" 1536 npm run -s test -w @finanzapp/web -- --reporter=dot
# API: el de la imagen (nest build = tsconfig.build.json) + el que incluye las pruebas.
step "api: tsc (build de la imagen)" api "npx tsc --noEmit -p tsconfig.build.json"
step "api: tsc (con pruebas)" api "npx tsc --noEmit -p tsconfig.json"
# "api: pruebas" corre DENTRO del contenedor finanzapp_api (ya levantado, con su propio
# cgroup); envolverlo en systemd-run en el HOST no limitaría al proceso real (jest corre
# adentro del contenedor, no en el `docker exec` del host). Un MemoryMax real ahí
# requeriría ponerle `mem_limit` al servicio api de docker-compose.dev.yml — eso afecta
# también al servidor de dev en caliente, no solo a esta prueba, así que no se decide
# aquí; solo se exige la misma RAM mínima del host antes de lanzarlo.
require_ram_mb 1536 "api: pruebas"
step "api: pruebas" api "npx jest --silent"
# Móvil: app y pruebas (tsconfig.test.json), vitest, Jest nativo y lint.
step "móvil: tsc (app)" bash -c "cd mobile && npx tsc --noEmit"
step "móvil: tsc (pruebas)" bash -c "cd mobile && npx tsc --noEmit -p tsconfig.test.json"
heavy "móvil: vitest" 1536 bash -c "cd mobile && npx vitest run --reporter=dot"
# Jest nativo (RN + expo-router reales) es históricamente el paso más pesado de todo
# verify.sh — mismo MemoryMax que usa build-apk.sh para Gradle.
heavy "móvil: jest nativo" 2048 bash -c "cd mobile && npm run -s test:native -- --silent"
step "móvil: lint" bash -c "cd mobile && npm run -s lint"

# M-2 (Fase 13-2) — Trivy sobre las dos imágenes de PRODUCCIÓN (no las de dev), recién
# construidas desde el estado actual del repo: falla si hay CRITICAL/HIGH con parche
# disponible (--ignore-unfixed: lo que todavía no tiene parche no bloquea el deploy, ya que no
# hay nada que hacer al respecto). Vía Docker (aquasec/trivy), sin instalar nada en el host.
# La caché de la base de vulnerabilidades persiste en TRIVY_CACHE_DIR (por omisión
# /tmp/trivy-cache; cada instancia puede fijar otra ruta) para no re-descargarla en cada corrida.
# --pkg-types os: M-2 es sobre el SO de la imagen (paquetes apk), no un audit de npm. La imagen
# del API arrastra node-tar/unzipper (dependencias de exceljs) con CVEs sin parche upstream —
# ese es el riesgo YA aceptado en L-4 ("licencia buffers", revisión documental en la Fase 13-3,
# sin acción de código en esta fase); dejar Trivy en modo "image" completo haría fallar
# "npm run verify" por un hallazgo que el propio plan ya decidió no tocar aquí.
TRIVY_CACHE_DIR="${TRIVY_CACHE_DIR:-/tmp/trivy-cache}"
mkdir -p "$TRIVY_CACHE_DIR"
# Fase 13-2 (blindaje): --memory/--memory-swap iguales (sin swap extra, para que un
# build que se desborda truene con OOM del propio build en vez de hundir el swap del
# CT) y --cpus, tanto en los `docker build` como en el `docker run` de Trivy.
trivy_scan() {
  # 1g se quedaba corto para la descarga/descompresión de la base de Trivy sola (sin
  # contar la imagen escaneada) y el proceso terminaba en OOM (exit 137) antes de
  # producir ningún hallazgo real — confundible con una vulnerabilidad real. 2g, probado.
  docker run --rm --memory=2g --memory-swap=2g --cpus=1 \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$TRIVY_CACHE_DIR:/root/.cache/trivy" \
    aquasec/trivy:latest image --pkg-types os --severity CRITICAL,HIGH --ignore-unfixed --exit-code 1 "$1"
}
heavy "web: build (dist, para la imagen y Trivy)" 1536 npm run -s build -w @finanzapp/web
# Este docker (buildx) ya no acepta --memory/--memory-swap/--cpus en `docker build`:
# los topes de los contenedores de build van unificados en --resource (clave=valor).
require_ram_mb 2048 "docker: build imagen api (para Trivy)"
step "docker: build imagen api (para Trivy)" docker build --network host --resource memory=2g --resource memory-swap=2g --resource cpu-quota=200000 -f api/Dockerfile -t finanzapp-api:verify-local .
require_ram_mb 2048 "docker: build imagen web (para Trivy)"
step "docker: build imagen web (para Trivy)" docker build --network host --resource memory=2g --resource memory-swap=2g --resource cpu-quota=200000 -f deploy/web.Dockerfile -t finanzapp-web:verify-local .
require_ram_mb 2048 "trivy: imagen api"
step "trivy: imagen api (CRITICAL/HIGH con parche)" trivy_scan finanzapp-api:verify-local
require_ram_mb 2048 "trivy: imagen web"
step "trivy: imagen web (CRITICAL/HIGH con parche)" trivy_scan finanzapp-web:verify-local

printf '%s\n' "${STEPS[@]}"
echo "verify: OK ($((SECONDS - START)) s)"
