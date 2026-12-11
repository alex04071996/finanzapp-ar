#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────
# FinanzApp — prueba de punta a punta de una instalación NUEVA (Fase 13-1).
#
#   scripts/e2e-fresh-install.sh
#
# Con contenedores desechables (red fz-e2e, BD fz-e2e-db, API fz-e2e-api en 127.0.0.1:3901):
#   imagen del API de este árbol → Postgres vacío → arranque (migrate deploy + semilla) →
#   modo instalación (sin token 403, token incorrecto 403, correcto 201, segundo 409) →
#   login → crear una cuenta → registrar un gasto → verlo en Movimientos.
#   Además: con secretos de ejemplo la API NO arranca.
# El token se lee del log y nunca se imprime. Todo se borra al terminar.
# ─────────────────────────────────────────────────────────────────────────
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
NET=fz-e2e; DB=fz-e2e-db; API=fz-e2e-api; IMG=finanzapp-api:e2e; PORT=3901
BASE="http://127.0.0.1:$PORT"
PASS=0
ok() { PASS=$((PASS + 1)); echo "  OK  $1"; }
fail() { echo "  FALLA  $1 (última respuesta: $(head -c 200 /tmp/fz-e2e-body 2>/dev/null | sed -E "s/[A-Za-z0-9_-]{30,}/…/g"))" >&2; docker logs "$API" 2>&1 | grep -vi 'token' | tail -20 >&2; exit 1; }
cleanup() {
  docker rm -f "$API" "$DB" "$API-bad" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

# Fase 13-3: topes de recursos, mismo criterio que verify.sh — este host corre contenedores
# de producción en vivo junto a los desechables de esta prueba.
AVAIL_MB="$(free -m | awk '/^Mem:/{print $7}')"
[ "$AVAIL_MB" -ge 1536 ] || { echo "ABORTADO: RAM disponible ${AVAIL_MB} MB < 1536 MB." >&2; exit 1; }
CT_LIMITS=(--memory=1g --memory-swap=1g --cpus=1)

echo "==> Imagen del API ($IMG)"
# Builder legacy (DOCKER_BUILDKIT=0): no acepta --resource (es de buildx); usa sus
# propias banderas clásicas de memoria/cpu.
DOCKER_BUILDKIT=0 docker build -q --network host --memory=1536m --memory-swap=1536m --cpu-quota=150000 -f "$REPO/api/Dockerfile" --build-arg APP_VERSION=e2e -t "$IMG" "$REPO" >/dev/null

DB_PASSWORD="$(openssl rand -hex 24)"; JWT_SECRET="$(openssl rand -hex 32)"
DATABASE_URL="postgresql://e2e:${DB_PASSWORD}@$DB:5432/e2e"
docker network create "$NET" >/dev/null
docker run -d --name "$DB" --network "$NET" "${CT_LIMITS[@]}" -e POSTGRES_DB=e2e -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD="$DB_PASSWORD" postgres:16-alpine >/dev/null
for _ in $(seq 1 30); do docker exec "$DB" pg_isready -U e2e -d e2e >/dev/null 2>&1 && break; sleep 1; done

echo "==> Secretos de ejemplo: la API no debe arrancar"
docker run --name "$API-bad" --network "$NET" "${CT_LIMITS[@]}" -e APP_ENV=dev -e SCHEDULER_ENABLED=false \
  -e DATABASE_URL="postgresql://e2e:<genera-una-contraseña>@$DB:5432/e2e" -e JWT_SECRET='<genera-un-secreto>' \
  "$IMG" sh -c 'node dist/main.js' >/dev/null 2>&1 && fail "arrancó con secretos de ejemplo"
grep -q 'secretos inválidos' <<<"$(docker logs "$API-bad" 2>&1)" && ok "secretos de ejemplo → no arranca" || fail "sin el mensaje de secretos inválidos"

echo "==> BD vacía → migrate deploy + semilla + arranque"
docker run -d --name "$API" --network "$NET" -p "127.0.0.1:$PORT:3000" "${CT_LIMITS[@]}" -e APP_ENV=dev -e SCHEDULER_ENABLED=false \
  -e DATABASE_URL="$DATABASE_URL" -e JWT_SECRET="$JWT_SECRET" -e CORS_ORIGINS="$BASE" -e APP_URL="$BASE" "$IMG" >/dev/null
unset DB_PASSWORD JWT_SECRET
for _ in $(seq 1 60); do curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break; sleep 2; done
curl -fsS "$BASE/api/health" >/dev/null || fail "health"
ok "health 200"
LOGS="$(docker logs "$API" 2>&1)" # una sola lectura (grep -q con pipefail cortaría la tubería)
grep -q 'Applying migration `0_base`' <<<"$LOGS" && ok "0_base aplicada" || fail "0_base"
grep -q '\[Semilla\] instance_config: created; tasas de ISR nuevas: 2' <<<"$LOGS" && ok "semilla mínima" || fail "semilla"

req() { # método ruta cuerpo [token] → imprime "status|cuerpo"
  local auth=()
  [ -n "${4:-}" ] && auth=(-H "Authorization: Bearer $4")
  curl -sS -o /tmp/fz-e2e-body -w '%{http_code}' -X "$1" -H 'Content-Type: application/json' "${auth[@]}" ${3:+-d "$3"} "$BASE$2"
}
json() { python3 -c "import json,sys; print(json.load(open('/tmp/fz-e2e-body'))$1)"; }

echo "==> Modo instalación"
[ "$(req GET /api/setup/status)" = 200 ] && [ "$(json "['required']")" = True ] && ok "status.required = true" || fail "status"
TOKEN="$(grep -o 'se muestra una sola vez): [A-Za-z0-9_-]*' <<<"$LOGS" | head -1 | sed 's/.*: //')"
[ -n "$TOKEN" ] && ok "token en el log (no se imprime)" || fail "token en el log"
[ "$(grep -c 'MODO INSTALACIÓN' <<<"$LOGS")" = 1 ] && ok "el token aparece una sola vez" || fail "token repetido"
ADMIN='{"username":"admin-e2e","password":"Clave-de-prueba-e2e-2026"'
[ "$(req POST /api/setup "$ADMIN}")" = 403 ] && ok "sin token → 403" || fail "sin token"
sleep 3 # N-1 (Fase 13-2): cada fallo arma un backoff (2s tras el 1º) antes del siguiente intento
[ "$(req POST /api/setup "$ADMIN,\"token\":\"incorrecto\"}")" = 403 ] && ok "token incorrecto → 403" || fail "token incorrecto"
sleep 5 # backoff tras el 2º fallo: 4s
[ "$(req POST /api/setup "$ADMIN,\"token\":\"$TOKEN\"}")" = 201 ] && ok "token correcto → administrador creado" || fail "setup"
[ "$(req POST /api/setup "{\"username\":\"intruso\",\"password\":\"Otra-clave-larga-2026\",\"token\":\"$TOKEN\"}")" = 409 ] && ok "segundo intento → cerrado (409)" || fail "segundo intento"
unset TOKEN LOGS
[ "$(req GET /api/setup/status)" = 200 ] && [ "$(json "['required']")" = False ] && ok "status.required = false" || fail "status cerrado"

echo "==> Login, cuenta y movimiento"
[ "$(req POST /api/auth/login '{"username":"admin-e2e","password":"Clave-de-prueba-e2e-2026","device_type":"mobile","device_id":"e2e0d1ce0000aaaa0001"}')" = 200 ] || fail "login"
AT="$(json "['access_token']")"; ok "login"
[ "$(req POST /api/debit/accounts '{"name":"Cuenta e2e","type":"cash","initial_balance":1000}' "$AT")" = 201 ] || fail "crear cuenta"
ACC="$(json "['id']")"; ok "cuenta creada"
TODAY="$(TZ=America/Mexico_City date +%F)"
[ "$(req POST /api/debit/transactions "{\"account_id\":\"$ACC\",\"type\":\"expense\",\"amount\":250,\"description\":\"Gasto e2e\",\"transaction_date\":\"$TODAY\"}" "$AT")" = 201 ] || fail "registrar gasto"
ok "gasto registrado"
[ "$(req GET "/api/movements?limit=10" '' "$AT")" = 200 ] || fail "movimientos"
[ "$(json "['items'][0]['description']")" = "Gasto e2e" ] && ok "el gasto aparece en Movimientos" || fail "gasto en el feed"
rm -f /tmp/fz-e2e-body
echo "e2e: OK ($PASS comprobaciones)"
