#!/usr/bin/env bash
# Conecta las fotos de la versión de PRUEBA con su depósito privado de Cloudflare R2 y suma las de ejemplo.
# Se corre en Google Cloud Shell, después de publicar-prueba.sh. Se puede repetir: no duplica nada.
# Uso: bash scripts/activar-fotos.sh ID-DE-LA-CUENTA-DE-CLOUDFLARE
set -euo pipefail
cd "$(dirname "$0")/.."

SERVICIO=corvera-prueba
REGION=southamerica-east1
SECRETO_BASE=corvera-prueba-database-url
SECRETO=corvera-prueba-storage-key
DEPOSITO=corvera-prueba-fotos
CA=server/certs/supabase-ca-2021.crt

fallar() { printf '\n✗ %s\n' "$1" >&2; exit 1; }
paso() { printf '\n== %s\n' "$1"; }
preguntar() { local v; read -r -p "$1: " v </dev/tty; printf '%s' "${v//[[:space:]]/}"; }
preguntar_oculto() { local v; read -r -s -p "$1 (no se ve al escribir): " v </dev/tty; echo >/dev/tty; printf '%s' "$v"; }
codificar() { node -e 'process.stdin.setEncoding("utf8");let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(encodeURIComponent(s)))'; }

[[ "${1:-}" =~ ^[0-9a-f]{32}$ ]] || fallar 'Falta el identificador de la cuenta de Cloudflare. Uso: bash scripts/activar-fotos.sh IDENTIFICADOR'
ENDPOINT="https://$1.r2.cloudflarestorage.com"
command -v gcloud >/dev/null || fallar 'Falta gcloud. Corré esto en Google Cloud Shell.'
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null ||
  fallar 'Hace falta Node 22 o más nuevo. En Cloud Shell: nvm install 22'
PROYECTO=$(gcloud config get-value project 2>/dev/null || true)
[[ -n "$PROYECTO" && "$PROYECTO" != '(unset)' ]] || fallar 'No hay un proyecto de Google elegido. Corré: gcloud config set project ID-DEL-PROYECTO'
URL=$(gcloud run services describe "$SERVICIO" --region "$REGION" --format='value(status.url)' 2>/dev/null) ||
  fallar "No encontré «${SERVICIO}» en el proyecto «${PROYECTO}». Revisá el proyecto elegido o publicá primero con scripts/publicar-prueba.sh."
# De la conexión guardada solo se usan el proyecto y el servidor: la contraseña de la API no alcanza para cargar ejemplos.
conexion=$(gcloud secrets versions access latest --secret="$SECRETO_BASE") || fallar 'Google no dejó leer la conexión guardada de la base.'
[[ "$conexion" =~ ^postgresql://app_gateway\.([a-z0-9]+):[^@]*@([a-z0-9.-]+\.pooler\.supabase\.com):6543/ ]] ||
  fallar 'La conexión guardada no tiene la forma esperada. Volvé a publicar con scripts/publicar-prueba.sh.'
REF=${BASH_REMATCH[1]}
HOST=${BASH_REMATCH[2]}
unset conexion

echo "Se van a conectar las fotos de ${URL}"
echo 'En Cloudflare, la pantalla de la clave recién creada muestra estos dos datos:'
clave_id=$(preguntar 'Access Key ID')
[[ "$clave_id" =~ ^[0-9a-f]{32}$ ]] || fallar 'Ese no es el Access Key ID: tiene 32 letras y números.'
clave=$(preguntar_oculto 'Secret Access Key')
clave=${clave//[[:space:]]/}
[[ "$clave" =~ ^[0-9a-f]{64}$ ]] || fallar 'Ese no es el Secret Access Key: tiene 64 letras y números.'
clave_base=$(preguntar_oculto 'Contraseña de la base de Supabase')
[[ -n "$clave_base" ]] || fallar 'Falta la contraseña de la base.'

paso 'Comprobar el depósito'
permiso=$(curl -sS -o /dev/null -w '%{http_code}' -X OPTIONS -H "Origin: ${URL}" -H 'Access-Control-Request-Method: PUT' \
  -H 'Access-Control-Request-Headers: content-type' "${ENDPOINT}/${DEPOSITO}/prueba") || fallar 'Cloudflare no respondió. Probá de nuevo.'
[[ "$permiso" == 20[04] ]] || fallar "El depósito no acepta fotos desde ${URL} (respuesta ${permiso}). Pasame este mensaje: se corrige en Cloudflare."

paso 'Sumar las fotos de ejemplo (son dibujos)'
npm ci --no-audit --no-fund --silent
npm run -s build:api >/dev/null
ADMIN_DATABASE_URL="postgresql://postgres.${REF}:$(printf %s "$clave_base" | codificar)@${HOST}:5432/postgres?sslmode=verify-full&sslrootcert=${CA}" \
  STORAGE_ENDPOINT="$ENDPOINT" STORAGE_BUCKET="$DEPOSITO" STORAGE_ACCESS_KEY_ID="$clave_id" STORAGE_SECRET_ACCESS_KEY="$clave" \
  npm run -s db:seed-photos ||
  fallar 'No se pudieron sumar. Si arriba dice «storage» y 401 o 403, revisá la clave de Cloudflare; si dice «password», la de la base.'

paso 'Conectar la app'
gcloud secrets describe "$SECRETO" >/dev/null 2>&1 ||
  gcloud secrets create "$SECRETO" --replication-policy=automatic --quiet
printf %s "$clave" | gcloud secrets versions add "$SECRETO" --data-file=- --quiet
gcloud secrets add-iam-policy-binding "$SECRETO" --member="serviceAccount:${SERVICIO}@${PROYECTO}.iam.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor --quiet >/dev/null
# El permiso recién dado puede tardar unos segundos en regir.
for intento in 1 2 3 4; do
  gcloud run services update "$SERVICIO" --region "$REGION" --quiet \
    --update-secrets "STORAGE_SECRET_ACCESS_KEY=${SECRETO}:latest" \
    --update-env-vars "STORAGE_ENDPOINT=${ENDPOINT},STORAGE_BUCKET=${DEPOSITO},STORAGE_ACCESS_KEY_ID=${clave_id}" && break
  ((intento < 4)) || fallar 'Google no aplicó el cambio. La app sigue como estaba. Copiá los mensajes de arriba, que no incluyen claves.'
  sleep 15
done
curl -fsS --retry 5 --retry-delay 3 "${URL}/api/health" >/dev/null || fallar 'La app no responde después del cambio. Copiá los mensajes de arriba, que no incluyen claves.'

cat <<FIN

✓ Fotos conectadas: ${URL}

  Entrá como patricia@corvera.test, abrí a María Fernández y tocá «Ver las 12 fotos».
  Son dibujos. No saques fotos de personas reales en esta versión.
FIN
