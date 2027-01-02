# Correr y probar la API

La API está en `server/` y sirve también la app compilada, así que alcanza con una dirección. Usa los mismos tipos,
validaciones y reglas que la app (`src/modules/*/schemas` y `domain`).

## En local, con datos ficticios

Hace falta Node 22 y un PostgreSQL 16 de prueba. Las variables, en un archivo `.env` que no se sube:

```bash
ADMIN_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres
API_DB_PASSWORD=elegir-una
DATABASE_URL=postgres://app_gateway:elegir-una@localhost:5432/postgres
AUTH_LOCAL_PASSWORD=elegir-otra
STATIC_DIR=dist-app
# Fotos, contra el emulador local. Estos valores son públicos y solo sirven ahí.
STORAGE_ENDPOINT=http://localhost:9000/cdn-cgi/local/r2/s3
STORAGE_BUCKET=fotos-local
STORAGE_ACCESS_KEY_ID=solo-local
STORAGE_SECRET_ACCESS_KEY=solo-local
```

```bash
docker run -d --name corvera-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
npm install && npm run build:app && npm run build:api
npm run storage:local  # en otra terminal: el emulador de R2 de Cloudflare, sin cuenta
set -a; . ./.env; set +a
npm run db:migrate && npm run db:seed
npm run start:api      # http://localhost:8787
```

Cuentas de ejemplo, todas con la contraseña `AUTH_LOCAL_PASSWORD`: `patricia@corvera.test` (titular y médica),
`sofia@corvera.test` (recepción), `marta@corvera.test` (titular sin rol médico) y `juan@plataforma.test` (plataforma).

| Comando | Qué prueba |
|---|---|
| `npm run test:api` | Accesos denegados entre roles e instituciones, también a historia, originales y miniaturas, direcciones vencidas, doble reserva simultánea, seña, reintentos e ingreso. Compara cada respuesta con `openapi.yaml`. Usa `TEST_DATABASE_URL`, crea su propia base y necesita `storage:local` en marcha |
| `npm run test:e2e:api` | Invitar y entrar con Google, contra un Supabase falso. Dos personas en dos equipos con los mismos datos, y una consulta con fotos desde el celular. Con la base recién cargada |
| `bash docs/backend/sql/probar.sh` | Las reglas de la base, también las de entregas futuras |

## Configuración

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Conexión de la API, con `app_gateway`. Ese usuario no puede leer nada hasta identificar a la persona |
| `ADMIN_DATABASE_URL` | Solo para migrar y cargar ejemplos. No va en el servidor de la API |
| `API_DB_PASSWORD` | Contraseña de `app_gateway`. Se aplica al migrar |
| `DB_POOL_SIZE` | Conexiones por instancia. 5 si no se indica |
| `AUTH_PROVIDER` | `local` (solo desarrollo; no arranca en producción) o `supabase` |
| `AUTH_URL`, `AUTH_API_KEY` | Dirección de Supabase Auth, terminada en `/auth/v1`, y clave publicable |
| `AUTH_SECRET_KEY`, `SEED_PASSWORD` | Solo para `db:seed` con Supabase. Nunca en el servidor |
| `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | Fotos. Van las cuatro o ninguna: sin ellas, todo funciona menos las imágenes |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` | Google Calendar. Van las tres o ninguna. La última son 32 bytes en base64 (`openssl rand -base64 32`); si se pierde, hay que volver a conectar |
| `TASKS_CALLER`, `TASKS_AUDIENCE` | Cuenta de servicio de Cloud Scheduler y dirección de la app. Sin ellas, nadie puede correr las tareas programadas |
| `CLIENT_IP_HEADER` | Encabezado con la dirección de quien se conecta, por ejemplo `x-forwarded-for`. Sin esto, detrás de un intermediario el límite de intentos sería común a todos |
| `PORT` | Puerto. 8787 si no se indica |

## Cómo está armada

- **Un solo camino.** Toda ruta de una organización pasa por `forOrganization(permiso, …)`: verifica ingreso, membresía,
  permiso y módulo, y corre todo en una transacción con la identidad informada a la base.
- **Doble reserva.** La API comprueba y ofrece alternativas; la base decide. Si dos pedidos chocan, el segundo se repite y
  recibe `slot_taken`.
- **Ingreso.** El navegador habla solo con la API. Lo que renueva la sesión va en una cookie que la página no puede leer. Los
  permisos se leen de la base en cada pedido, nunca del ingreso: suspender a alguien rige en el pedido siguiente.
- **Proveedor de acceso reemplazable.** `auth/provider.ts` tiene cuatro operaciones, y el ingreso con Google aparte. El de Supabase se probó contra su
  servidor de código abierto corriendo en local; falta repetirlo en un proyecto real.
- **Registros.** Ruta sin valores, estado y duración. Sin nombres, identificadores ni búsquedas.
- **Migraciones.** Un archivo aplicado no se edita: el siguiente cambio va en uno nuevo. Funcionan sin superusuario.

## Historia, pendientes y fotos

- **Encenderlos.** Cada institución necesita los módulos `clinical` y `follow_ups`. Los creados desde la administración
  general y los datos de ejemplo ya los traen. Todavía no hay pantalla para apagarlos: es `organization_modules`.
- **Acceso.** `asTreatingDoctor` comprueba rol, institución y relación asistencial. La base repite el control: si la API se
  equivoca, no devuelve filas.
- **Subir una foto.** El celular pide permiso, sube directo a `incoming/` y avisa. La API baja el archivo, comprueba que sea JPG, PNG
  o WebP de hasta 20 MB, guarda el original tal cual en `<institución>/<paciente>/<foto>/` y arma la miniatura. El navegador
  nunca puede escribir en esa carpeta.
- **Ver una foto.** La API firma una dirección de 60 segundos después de comprobar permisos. Revocar un acceso corta la
  siguiente; la ya entregada sirve hasta que vence.

### Al crear el depósito en R2

El de la versión de prueba ya existe (`corvera-prueba-fotos`, sin respaldo porque solo tiene dibujos). Para cualquier otro:

- Depósito **sin acceso público** ni dominio propio: las direcciones firmadas solo existen en la dirección S3.
- Clave limitada a ese depósito, con lectura y escritura de objetos, guardada en el gestor de secretos.
- Permiso de origen cruzado (CORS) solo para la dirección de la app: métodos `GET` y `PUT`, encabezado `content-type`.
- Regla que borre `incoming/` al cumplir un día: ahí quedan los envíos ya guardados y los abandonados.
- Copia de respaldo aparte: R2 no está en las copias de la base.

Repetir ahí las pruebas: el emulador de Cloudflare es experimental y no reemplaza al servicio real.

## Foto de perfil

Dato administrativo y opcional: la ve todo el equipo y la cambian titulares y médicos. Recepción solo la ve. No tiene relación con las fotos
clínicas ni usa R2. El navegador la recorta y achica antes de subirla, y la base guarda una sola miniatura de 160 × 160 en
`patient_avatars`. La búsqueda devuelve `avatarId` y las imágenes se piden después, todas juntas: si tardan o fallan, quedan las
iniciales.

## Ingreso con Google

La persona titular invita por correo en Más → Equipo, y la invitada entra con «Continuar con Google». Solo entra un correo
invitado, o que ya tiene cuenta. La invitación vale 14 días y la app no envía ningún correo: hay que avisarle.

- **Recorrido.** La API arma la dirección, la persona elige su cuenta y vuelve a `/ingreso/google` con un código de un solo
  uso. La API lo cambia por el ingreso de siempre. El código no sirve en otro navegador.
- **Alta.** `accept_invitations_for_email` crea la cuenta, la membresía y los roles. A una médica le crea su agenda, con el horario de
  otra profesional del consultorio.
- **Secreto de Google.** Queda en Supabase. Ni la API ni el repositorio lo conocen.
- **Cuentas con contraseña.** Siguen funcionando.
- **Pruebas.** `e2e-api/supabase-falso.ts` hace de Supabase y Google. Falta repetirlas con los servicios reales y en un iPhone con la app
  instalada.

### Activarlo

No hay variables que configurar: el botón aparece solo, en un minuto, cuando Supabase lo tiene activado.

1. En Google Cloud, *Google Auth Platform*: completar nombre y correo de contacto, con público *External*. Crear un cliente
   *Web application* con esta dirección de retorno autorizada: `https://<proyecto>.supabase.co/auth/v1/callback`.
2. En Supabase, *Authentication → Providers → Google*: activar y pegar el identificador y el secreto del cliente.
3. En Supabase, *Authentication → URL Configuration*: poner la dirección de la app en *Site URL* y agregar
   `https://<dirección de la app>/ingreso/google` en *Redirect URLs*.

Se pide solo nombre y correo. Con esos datos Google no exige verificación ni lista de personas de prueba.

## Administración general

En `/plataforma`, la cuenta con rol `SUPER_ADMIN` crea consultorios, invita a su titular y los suspende o reactiva. No hace falta
volver a publicar ni tocar la base. Ese rol no ve turnos, pacientes ni equipo: solo el nombre y el correo de las titulares.

- **Consultorio nuevo.** Empieza con historia y pendientes encendidos, los servicios «Consulta» y «Control» de 30 minutos, y la marca neutra.
  La primera médica recibe un horario de lunes a viernes de 9 a 17. Zona horaria, moneda y teléfonos son de Bolivia.
- **Invitación.** Vale 14 días y hay una sola pendiente: volver a invitar la reemplaza. Cuando ya hay una titular, el equipo lo maneja ella.
- **Suspender.** Corta el acceso de todo el equipo en el pedido siguiente y detiene Google Calendar. No borra nada.

### Elegir la cuenta

Una sola vez, en el editor SQL de Supabase, con una cuenta que ya haya entrado a la app:

```sql
SELECT app.set_platform_admin('correo@ejemplo.com');
```

Deja a esa cuenta como la única de administración general, así que también le quita el rol a la de ejemplo (`juan@plataforma.test`).
No cambia sus roles en ningún consultorio. Ningún usuario de la app puede correrlo.

## Google Calendar

La titular lo conecta en Más → Google Calendar. Los turnos de su agenda se copian en un calendario nuevo de la cuenta de Google que
elija, que puede no ser la que usa para ingresar. Lo que se anota en ese calendario llega a «Completar turnos».

- **Permiso mínimo.** `calendar.app.created` solo deja manejar los calendarios que creó la app. No puede ver los demás.
- **Qué se ve.** Se elige antes de conectar: «María F. · Pendiente» o «Turno reservado». Nunca salen servicio, teléfono, notas ni lo anotado al
  reservar, que puede nombrar el tratamiento. Un turno sin paciente elegida es «Turno reservado». El evento lleva un enlace que pide ingresar.
- **Sin duplicados.** El evento usa el identificador del turno. `google_event_links` guarda qué versión se envió, y la vista
  `google_sync` compara: lo que no coincide está pendiente. Un corte en cualquier punto se corrige en la siguiente pasada.
- **Cuándo se envía.** La app pide `calendar-connection/sync` al guardar. Cloud Scheduler llama a `/tasks/calendar-sync` cada 5 minutos por lo que
  haya quedado, como un cambio de nombre o un error de Google. La tarea solo acepta pedidos firmados por Google para su cuenta de servicio.
- **Qué se lee.** Solo ese calendario, con sincronización incremental (`google/receive.ts`) y una lectura completa por día. Un evento con horario es un
  turno por completar. Si parece un bloqueo, dura más de 8 horas o se repite, es un bloqueo que se puede cambiar. Se ignora lo de todo el día y lo
  «Disponible». Se guarda el título y el horario, no la descripción. Ese título lo ve todo el equipo.
- **Hasta completarlo, el evento queda como se escribió.** Después muestra el perfil elegido. Sus anotaciones y el color se respetan siempre.
- **Cambios en los dos lados.** `google_event_links` guarda el último horario en que coincidieron. Si cambió uno, vale ese. Si cambiaron los dos, se
  pregunta (`google-review`). Borrar el evento cancela el turno, salvo que esté confirmado, señado o con cambios sin enviar: ahí también se pregunta.
  Lo ya atendido se conserva. Una reserva que llega encimada se guarda y se marca.
- **Cuándo se lee.** Al abrir o actualizar la agenda, como mucho cada 15 segundos, y cada 5 minutos con Cloud Scheduler.
- **Permiso guardado.** Cifrado con `GOOGLE_TOKEN_KEY`, que no está en la base. El usuario `app_api` no puede leerlo; solo `app_worker`.
- **Si se quita el permiso o se borra el calendario,** la agenda avisa a la titular. Al volver a conectar se pone al día.
- **Pruebas.** `e2e-api/google-falso.ts` hace de Google. Falta repetirlas con el servicio real.

### Activarlo

1. En Google Cloud, *Google Auth Platform → Clients*: crear un cliente *Web application* con la dirección de retorno
   `https://<dirección de la app>/conexion/google-calendar`. Puede ser el del ingreso, si se tiene su secreto.
2. En *Audience*, publicar la app (*In production*). En modo de prueba, Google corta la conexión a los 7 días. El botón se habilita al completar
   *Branding* con las páginas públicas de `public/`: `acerca.html`, `privacidad.html` y `terminos.html`. **Son un borrador:** antes hay que
   completar lo marcado y revisarlas. Si cambia lo que la app hace con los datos de Google, actualizarlas.
3. En Cloud Shell, con la app ya publicada: `bash scripts/activar-calendario.sh`. Pide el identificador y el secreto, y programa la tarea.

Si Google muestra un aviso de app sin verificar, es porque considera sensible el permiso. Conviene verificarla antes de sumar otras instituciones.

## Contenedor

`Dockerfile` arma una imagen estándar que escucha en `PORT`, no escribe en disco y termina los pedidos en curso al
apagarse. En un servicio que crea y apaga instancias, como Cloud Run:

- **Conexiones.** El total es `DB_POOL_SIZE` por la cantidad máxima de instancias. La API funciona con un agrupador en modo
  transacción; `db:migrate` necesita una conexión directa o en modo sesión.
- **Límite de intentos.** Se cuenta en memoria, por instancia. Con varias conviene llevarlo a la base.
- **Tareas de fondo.** No hay procesos siempre encendidos. La sincronización con Google corre dentro de pedidos: los de la app y los de
  Cloud Scheduler.

## Versión de prueba en la nube

`scripts/publicar-prueba.sh` carga los datos ficticios en un proyecto de Supabase y publica la app en Cloud Run, para abrirla
desde varios equipos. Se corre en Google Cloud Shell, con un proyecto de Google que tenga facturación:

```bash
git clone https://github.com/JuaniPardo/gestiona-consultorios.git && bash gestiona-consultorios/scripts/publicar-prueba.sh
```

- Pide las claves en la terminal sin mostrarlas. La conexión de la API queda en Secret Manager; la contraseña de la base y la
  clave secreta de Supabase no se guardan.
- La app corre con una cuenta de servicio que solo puede leer ese secreto, y con una sola instancia como máximo.
- La conexión a la base comprueba el certificado de Supabase (`server/certs`). Es público y vence el 26 de abril de 2031.
- Se puede repetir para publicar una versión nueva: aplica las migraciones que falten y no toca los datos. Si la base se cargó
  antes de que existiera la historia, suma los ejemplos de historia y pendientes y enciende esos módulos.
- Las fotos se conectan una sola vez, después, con `bash scripts/activar-fotos.sh ID-DE-LA-CUENTA-DE-CLOUDFLARE`. Pide la clave
  de R2, comprueba el depósito, suma las fotos de ejemplo y guarda la clave en Secret Manager. Volver a publicar la conserva.
  Hasta entonces, las fotos avisan que no están disponibles y el resto funciona.
- La dirección es pública, con ingreso. **Solo datos ficticios.**

## Falta antes de usarla con datos reales

- Validar con la médica titular alergias, consentimiento informado, lote y complicaciones. No están en la app.
- Probar la cámara en un iPhone real contra R2.
- Segundo factor para titulares y médicos, recuperar la contraseña y cierre por inactividad.
- Pantallas para cambiar los roles de alguien que ya entró, y para horarios y catálogo. Hoy se cargan en la base.
- Limpieza de claves de reintento vencidas: se guardan, pero nada las borra.
- Repetir las pruebas en el proveedor elegido, restaurar una copia y revisar los [controles previos](04-backend-y-alojamiento.md#antes-del-primer-dato-real).
