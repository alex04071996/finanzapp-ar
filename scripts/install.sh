#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────
# FinanzApp — instalación de una instancia NUEVA (Fase 13-1).
#
#   scripts/install.sh <directorio> <url-pública>
#     p. ej.: scripts/install.sh /srv/finanzapp http://finanzas.example
#
# Crea <directorio>/.env desde deploy/.env.example con secretos NUEVOS y aleatorios
# (contraseña de la BD y JWT_SECRET, en hexadecimal: sin caracteres que rompan la URL),
# chmod 600, y copia deploy/docker-compose.example.yml como docker-compose.yml.
# Nunca imprime los secretos ni sobrescribe un .env existente.
# Después: construir o cargar las imágenes (finanzapp-api:<TAG>, finanzapp-web:<TAG>),
# `TAG=<TAG> docker compose up -d`, y buscar en `docker compose logs api` el token de
# instalación para crear el administrador desde la web.
# ─────────────────────────────────────────────────────────────────────────
set -euo pipefail
DIR="${1:?Uso: install.sh <directorio> <url-pública>}"
URL="${2:?Uso: install.sh <directorio> <url-pública>}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
[[ "$URL" =~ ^https?://[^[:space:]\<\>]+$ ]] || { echo "URL pública inválida: usa http(s)://host[:puerto]" >&2; exit 1; }
command -v openssl >/dev/null || { echo "Falta openssl." >&2; exit 1; }
mkdir -p "$DIR"
[ -e "$DIR/.env" ] && { echo "Ya existe $DIR/.env: no se sobrescribe (bórralo a mano si quieres empezar de cero)." >&2; exit 1; }

umask 077
DB_PASSWORD="$(openssl rand -hex 24)"
JWT_SECRET="$(openssl rand -hex 32)"
sed -e "s#<genera-una-contraseña>#${DB_PASSWORD}#g" \
    -e "s#<genera-un-secreto>#${JWT_SECRET}#" \
    -e "s#<http://tu-servidor>#${URL}#g" \
    "$REPO/deploy/.env.example" > "$DIR/.env"
unset DB_PASSWORD JWT_SECRET
chmod 600 "$DIR/.env"
if grep -v '^#' "$DIR/.env" | grep -q '<'; then
  rm -f -- "$DIR/.env"
  echo "Quedaron marcadores sin reemplazar; no se creó el .env." >&2
  exit 1
fi
cp "$REPO/deploy/docker-compose.example.yml" "$DIR/docker-compose.yml"
echo "Listo: $DIR/.env (600, secretos nuevos; no se muestran) y $DIR/docker-compose.yml."
echo "Siguiente: cd $DIR && TAG=<tag> docker compose up -d && docker compose logs api | grep -i 'MODO INSTALACIÓN'"
