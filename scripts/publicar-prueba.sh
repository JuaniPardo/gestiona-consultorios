#!/usr/bin/env bash
# Publica la versión de PRUEBA, con datos ficticios, en la cuenta de Google de quien lo corre.
# Pensado para Google Cloud Shell. Se puede repetir: no borra ni duplica datos.
# Ver docs/backend/desarrollo.md. Nada de lo que se escribe acá queda en el repositorio ni en pantalla.
set -euo pipefail
cd "$(dirname "$0")/.."

SERVICIO=corvera-prueba
REGION=southamerica-east1
SECRETO=corvera-prueba-database-url
CUENTA=corvera-prueba
CA=server/certs/supabase-ca-2021.crt

fallar() { printf '\n✗ %s\n' "$1" >&2; exit 1; }
paso() { printf '\n== %s\n' "$1"; }
preguntar() { local v; read -r -p "$1: " v </dev/tty; printf '%s' "${v//[[:space:]]/}"; }
preguntar_oculto() { local v; read -r -s -p "$1 (no se ve al escribir): " v </dev/tty; echo >/dev/tty; printf '%s' "$v"; }
codificar() { node -e 'process.stdin.setEncoding("utf8");let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(encodeURIComponent(s)))'; }

command -v gcloud >/dev/null || fallar 'Falta gcloud. Corré esto en Google Cloud Shell.'
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null ||
  fallar 'Hace falta Node 22 o más nuevo. En Cloud Shell: nvm install 22'

PROYECTO=$(gcloud config get-value project 2>/dev/null || true)
[[ -n "$PROYECTO" && "$PROYECTO" != '(unset)' ]] || fallar 'No hay un proyecto de Google elegido. Corré: gcloud config set project ID-DEL-PROYECTO'
echo "Se va a publicar «${SERVICIO}» en el proyecto de Google «${PROYECTO}», con datos ficticios."
[[ "$(preguntar 'Escribí si para seguir')" == si ]] || fallar 'No se hizo nada.'

paso 'Datos del proyecto de Supabase'
echo 'En Supabase: botón Connect, opción Session pooler. Copiá la dirección tal cual, con [YOUR-PASSWORD] sin reemplazar.'
conexion=$(preguntar 'Dirección de Session pooler')
[[ "$conexion" =~ ^postgres(ql)?://postgres\.([a-z0-9]+):[^@]*@([a-z0-9.-]+\.pooler\.supabase\.com):5432/postgres ]] ||
  fallar 'Esa dirección no es la de Session pooler. Tiene que incluir pooler.supabase.com:5432.'
REF=${BASH_REMATCH[2]}
HOST=${BASH_REMATCH[3]}
clave_base=$(preguntar_oculto 'Contraseña de la base')
[[ -n "$clave_base" ]] || fallar 'Falta la contraseña de la base.'
echo 'En Supabase: Settings, API Keys.'
publicable=$(preguntar 'Clave publicable (empieza con sb_publishable_)')
[[ "$publicable" == sb_publishable_* ]] || fallar 'Esa no es la clave publicable.'
secreta=$(preguntar_oculto 'Clave secreta (empieza con sb_secret_)')
[[ "$secreta" == sb_secret_* ]] || fallar 'Esa no es la clave secreta.'
echo 'Elegí una contraseña para entrar a la app de prueba, de 12 caracteres o más.'
ingreso=$(preguntar_oculto 'Contraseña de ingreso')
((${#ingreso} >= 12)) || fallar 'La contraseña de ingreso tiene que tener 12 caracteres o más.'
[[ "$(preguntar_oculto 'Repetila')" == "$ingreso" ]] || fallar 'Las contraseñas no coinciden.'

AUTH="https://${REF}.supabase.co/auth/v1"
firmas=$(curl -fsS -H "apikey: ${publicable}" "${AUTH}/.well-known/jwks.json") || fallar 'Supabase no respondió. Revisá la clave publicable y que el proyecto haya terminado de crearse.'
[[ "$firmas" =~ \"(ES256|RS256|EdDSA)\" ]] ||
  fallar 'El proyecto firma los ingresos con el sistema viejo. En Supabase: Settings, JWT Keys, Migrate JWT secret y después Rotate keys. Luego repetí este comando.'

paso 'Preparar la base'
npm ci --no-audit --no-fund --silent
npm run -s build:api >/dev/null
clave_api=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
export ADMIN_DATABASE_URL="postgresql://postgres.${REF}:$(printf %s "$clave_base" | codificar)@${HOST}:5432/postgres?sslmode=verify-full&sslrootcert=${CA}"
API_DB_PASSWORD="$clave_api" npm run -s db:migrate
AUTH_PROVIDER=supabase AUTH_URL="$AUTH" AUTH_SECRET_KEY="$secreta" SEED_PASSWORD="$ingreso" npm run -s db:seed
unset ADMIN_DATABASE_URL

paso 'Preparar Google Cloud'
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com iam.googleapis.com compute.googleapis.com --quiet ||
  fallar 'Google no habilitó los servicios. Suele faltar la facturación: activala en console.cloud.google.com/billing y repetí.'
correo="${CUENTA}@${PROYECTO}.iam.gserviceaccount.com"
# La app corre con una cuenta propia que solo puede leer su secreto.
gcloud iam service-accounts describe "$correo" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$CUENTA" --display-name='Corvera, versión de prueba' --quiet
gcloud secrets describe "$SECRETO" >/dev/null 2>&1 ||
  gcloud secrets create "$SECRETO" --replication-policy=automatic --quiet
printf 'postgresql://app_gateway.%s:%s@%s:6543/postgres?sslmode=verify-full&sslrootcert=%s' "$REF" "$clave_api" "$HOST" "$CA" |
  gcloud secrets versions add "$SECRETO" --data-file=- --quiet
# Una cuenta recién creada puede tardar unos segundos en existir para los demás servicios.
for intento in 1 2 3 4 5 6; do
  gcloud secrets add-iam-policy-binding "$SECRETO" --member="serviceAccount:${correo}" \
    --role=roles/secretmanager.secretAccessor --quiet >/dev/null 2>&1 && break
  ((intento < 6)) || fallar 'Google no dio el permiso para leer el secreto. Repetí el comando en unos minutos.'
  sleep 10
done
numero=$(gcloud projects describe "$PROYECTO" --format='value(projectNumber)')
for intento in 1 2 3 4 5 6; do
  gcloud projects add-iam-policy-binding "$PROYECTO" --member="serviceAccount:${numero}-compute@developer.gserviceaccount.com" \
    --role=roles/run.builder --condition=None --quiet >/dev/null 2>&1 && break
  ((intento < 6)) || fallar 'Google no dio el permiso para armar la app. Repetí el comando en unos minutos.'
  sleep 10
done

paso 'Publicar (tarda unos minutos)'
# «update» y no «set»: conserva lo que haya agregado scripts/activar-fotos.sh.
# Una sola instancia: el límite de intentos de ingreso se cuenta en memoria y el gasto queda acotado.
gcloud run deploy "$SERVICIO" --source . --region "$REGION" --service-account "$correo" --allow-unauthenticated \
  --min-instances 0 --max-instances 1 --memory 512Mi --quiet \
  --update-secrets "DATABASE_URL=${SECRETO}:latest" \
  --update-env-vars "AUTH_PROVIDER=supabase,AUTH_URL=${AUTH},AUTH_API_KEY=${publicable},CLIENT_IP_HEADER=x-forwarded-for"

URL=$(gcloud run services describe "$SERVICIO" --region "$REGION" --format='value(status.url)')
paso 'Comprobar'
curl -fsS --retry 5 --retry-delay 3 "${URL}/api/health" >/dev/null || fallar 'La app se publicó pero no responde. Copiá los mensajes de arriba, que no incluyen claves.'
codigo=$(INGRESO="$ingreso" node -e 'process.stdout.write(JSON.stringify({email:"patricia@corvera.test",password:process.env.INGRESO}))' |
  curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' --data-binary @- "${URL}/api/v1/auth/login")
[[ "$codigo" == 200 ]] || fallar "La app responde, pero el ingreso de prueba dio ${codigo}. Si ya habías cargado los ejemplos antes, sigue valiendo la contraseña de esa primera vez."

cat <<FIN

✓ Lista: ${URL}

  En el iPhone:   patricia@corvera.test
  En la MacBook:  sofia@corvera.test
  Contraseña:     la de ingreso que elegiste

Son datos ficticios. No cargues pacientes reales.
Para borrar la publicación: gcloud run services delete ${SERVICIO} --region ${REGION}
FIN
