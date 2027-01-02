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
```

```bash
docker run -d --name corvera-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
npm install && npm run build:app && npm run build:api
set -a; . ./.env; set +a
npm run db:migrate && npm run db:seed
npm run start:api      # http://localhost:8787
```

Cuentas de ejemplo, todas con la contraseña `AUTH_LOCAL_PASSWORD`: `patricia@corvera.test` (titular y médica),
`sofia@corvera.test` (recepción), `marta@corvera.test` (titular sin rol médico) y `juan@plataforma.test` (plataforma).

| Comando | Qué prueba |
|---|---|
| `npm run test:api` | Accesos denegados entre roles e instituciones, doble reserva simultánea, seña, reintentos e ingreso. Compara cada respuesta con `openapi.yaml`. Usa `TEST_DATABASE_URL` y crea su propia base |
| `npm run test:e2e:api` | Dos personas en dos equipos con los mismos datos |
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
| `CLIENT_IP_HEADER` | Encabezado con la dirección de quien se conecta, por ejemplo `x-forwarded-for`. Sin esto, detrás de un intermediario el límite de intentos sería común a todos |
| `PORT` | Puerto. 8787 si no se indica |

## Cómo está armada

- **Un solo camino.** Toda ruta de una organización pasa por `forOrganization(permiso, …)`: verifica ingreso, membresía,
  permiso y módulo, y corre todo en una transacción con la identidad informada a la base.
- **Doble reserva.** La API comprueba y ofrece alternativas; la base decide. Si dos pedidos chocan, el segundo se repite y
  recibe `slot_taken`.
- **Ingreso.** El navegador habla solo con la API. Lo que renueva la sesión va en una cookie que la página no puede leer. Los
  permisos se leen de la base en cada pedido, nunca del ingreso: suspender a alguien rige en el pedido siguiente.
- **Proveedor de acceso reemplazable.** `auth/provider.ts` tiene cuatro operaciones. El de Supabase se probó contra su
  servidor de código abierto corriendo en local; falta repetirlo en un proyecto real.
- **Registros.** Ruta sin valores, estado y duración. Sin nombres, identificadores ni búsquedas.
- **Migraciones.** Un archivo aplicado no se edita: el siguiente cambio va en uno nuevo. Funcionan sin superusuario.

## Contenedor

`Dockerfile` arma una imagen estándar que escucha en `PORT`, no escribe en disco y termina los pedidos en curso al
apagarse. En un servicio que crea y apaga instancias, como Cloud Run:

- **Conexiones.** El total es `DB_POOL_SIZE` por la cantidad máxima de instancias. La API funciona con un agrupador en modo
  transacción; `db:migrate` necesita una conexión directa o en modo sesión.
- **Límite de intentos.** Se cuenta en memoria, por instancia. Con varias conviene llevarlo a la base.
- **Tareas de fondo.** Hoy no hay. La futura sincronización con Google no debe depender de un proceso siempre encendido: necesita
  un disparador programado o una instancia con procesador asignado siempre.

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
- Se puede repetir para publicar una versión nueva: aplica las migraciones que falten y no toca los datos.
- La dirección es pública, con ingreso. **Solo datos ficticios.**

## Falta antes de usarla con datos reales

- Segundo factor para titulares y médicos, recuperar la contraseña y cierre por inactividad.
- Pantallas para invitar y suspender al equipo, y para horarios y catálogo. Hoy se cargan en la base.
- Limpieza de claves de reintento vencidas: se guardan, pero nada las borra.
- Repetir las pruebas en el proveedor elegido, restaurar una copia y revisar los [controles previos](04-backend-y-alojamiento.md#antes-del-primer-dato-real).
