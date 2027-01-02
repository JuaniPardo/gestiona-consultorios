#!/usr/bin/env bash
# Activa Google Calendar en la versión de PRUEBA y programa el repaso de turnos pendientes cada 5 minutos.
# Se corre en Google Cloud Shell, después de publicar-prueba.sh. Se puede repetir: no duplica nada.
# Antes hay que crear el cliente de Google: ver «Google Calendar» en docs/backend/desarrollo.md.
set -euo pipefail

SERVICIO=corvera-prueba
REGION=southamerica-east1
SECRETO_CLIENTE=corvera-prueba-google-client-secret
SECRETO_CLAVE=corvera-prueba-google-token-key
CUENTA_TAREAS=corvera-prueba-tareas
TAREA=corvera-prueba-calendario

fallar() { printf '\n✗ %s\n' "$1" >&2; exit 1; }
paso() { printf '\n== %s\n' "$1"; }
preguntar() { local v; read -r -p "$1: " v </dev/tty; printf '%s' "${v//[[:space:]]/}"; }
preguntar_oculto() { local v; read -r -s -p "$1 (no se ve al escribir): " v </dev/tty; echo >/dev/tty; printf '%s' "${v//[[:space:]]/}"; }

command -v gcloud >/dev/null || fallar 'Falta gcloud. Corré esto en Google Cloud Shell.'
PROYECTO=$(gcloud config get-value project 2>/dev/null || true)
[[ -n "$PROYECTO" && "$PROYECTO" != '(unset)' ]] || fallar 'No hay un proyecto de Google elegido. Corré: gcloud config set project ID-DEL-PROYECTO'
URL=$(gcloud run services describe "$SERVICIO" --region "$REGION" --format='value(status.url)' 2>/dev/null) ||
  fallar "No encontré «${SERVICIO}» en el proyecto «${PROYECTO}». Revisá el proyecto elegido o publicá primero con scripts/publicar-prueba.sh."
# Una publicación anterior a esta función no conoce la dirección y responde 404.
codigo=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "${URL}/api/v1/tasks/calendar-sync") || fallar 'La app no responde. Probá de nuevo.'
[[ "$codigo" == 403 ]] || fallar 'La app publicada es anterior a Google Calendar. Publicá primero con scripts/publicar-prueba.sh y repetí este comando.'

echo "Se va a activar Google Calendar en ${URL}"
echo "El cliente de Google tiene que tener esta dirección de retorno: ${URL}/conexion/google-calendar"
cliente=$(preguntar 'Client ID (termina en .apps.googleusercontent.com)')
[[ "$cliente" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]] || fallar 'Ese no es el Client ID.'
secreto=$(preguntar_oculto 'Client secret')
[[ "$secreto" =~ ^[A-Za-z0-9_-]{20,}$ ]] || fallar 'Ese no es el Client secret: suele empezar con GOCSPX-.'

paso 'Preparar Google Cloud'
gcloud services enable calendar-json.googleapis.com cloudscheduler.googleapis.com secretmanager.googleapis.com iam.googleapis.com --quiet ||
  fallar 'Google no habilitó los servicios. Copiá los mensajes de arriba, que no incluyen claves.'
correo="${SERVICIO}@${PROYECTO}.iam.gserviceaccount.com"
tareas="${CUENTA_TAREAS}@${PROYECTO}.iam.gserviceaccount.com"
# No tiene ningún permiso: solo sirve para firmar los pedidos programados.
gcloud iam service-accounts describe "$tareas" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$CUENTA_TAREAS" --display-name='Corvera, tareas programadas de prueba' --quiet
for nombre in "$SECRETO_CLIENTE" "$SECRETO_CLAVE"; do
  gcloud secrets describe "$nombre" >/dev/null 2>&1 || gcloud secrets create "$nombre" --replication-policy=automatic --quiet
  gcloud secrets add-iam-policy-binding "$nombre" --member="serviceAccount:${correo}" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
done
printf %s "$secreto" | gcloud secrets versions add "$SECRETO_CLIENTE" --data-file=- --quiet
unset secreto
# La clave que cifra los permisos se crea una sola vez: cambiarla obligaría a volver a conectar los calendarios.
gcloud secrets versions describe latest --secret="$SECRETO_CLAVE" >/dev/null 2>&1 ||
  head -c 32 /dev/urandom | base64 | tr -d '\n' | gcloud secrets versions add "$SECRETO_CLAVE" --data-file=- --quiet

paso 'Conectar la app'
# El permiso recién dado puede tardar unos segundos en regir.
for intento in 1 2 3 4; do
  gcloud run services update "$SERVICIO" --region "$REGION" --quiet \
    --update-secrets "GOOGLE_CLIENT_SECRET=${SECRETO_CLIENTE}:latest,GOOGLE_TOKEN_KEY=${SECRETO_CLAVE}:latest" \
    --update-env-vars "GOOGLE_CLIENT_ID=${cliente},TASKS_CALLER=${tareas},TASKS_AUDIENCE=${URL}" && break
  ((intento < 4)) || fallar 'Google no aplicó el cambio. La app sigue como estaba. Copiá los mensajes de arriba, que no incluyen claves.'
  sleep 15
done
curl -fsS --retry 5 --retry-delay 3 "${URL}/api/health" >/dev/null || fallar 'La app no responde después del cambio. Copiá los mensajes de arriba, que no incluyen claves.'

paso 'Programar el repaso cada 5 minutos'
accion=create
gcloud scheduler jobs describe "$TAREA" --location "$REGION" >/dev/null 2>&1 && accion=update
for intento in 1 2 3 4; do
  gcloud scheduler jobs "$accion" http "$TAREA" --location "$REGION" --schedule '*/5 * * * *' --time-zone Etc/UTC \
    --uri "${URL}/api/v1/tasks/calendar-sync" --http-method POST --attempt-deadline 60s \
    --oidc-service-account-email "$tareas" --oidc-token-audience "$URL" --quiet >/dev/null && break
  ((intento < 4)) || fallar 'No se pudo programar el repaso. Copiá los mensajes de arriba, que no incluyen claves, y repetí el comando.'
  sleep 15
done

cat <<FIN

✓ Google Calendar activado: ${URL}

  Entrá como patricia@corvera.test y abrí Más → Google Calendar → Conectar con Google.
  Podés usar cualquier cuenta de Google. Son turnos ficticios.
FIN
