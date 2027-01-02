# 03 · API

El contrato está en [openapi.yaml](openapi.yaml) (OpenAPI 3.1) y describe **las 73 operaciones de la aplicación**.
Con `VITE_API_MODE=http`, la app deja la API simulada y llama a la real sin cambiar pantallas.

**Comprobado el 2 de enero de 2027.** Se compararon con el contrato 428 pedidos y respuestas de la API simulada: los
de las pruebas de la demo y llamadas directas a las 7 operaciones que esas pruebas no cubren. No hubo diferencias. Las operaciones de la entrega B se
comparan además en cada prueba de la API real. Los esquemas salen de los tipos y validaciones del frontend. Si
esos cambian, hay que actualizar el contrato.

## Operaciones

Salvo las de sesión, todas empiezan con `/api/v1/organizations/{orgId}`.

| Grupo | Operaciones | Entrega |
|---|---|---|
| Sesión | `POST /auth/login`, `/auth/refresh` y `/auth/logout`, `GET /auth/options`, `POST /auth/google/start` y `/auth/google`, `GET /session`, `GET /platform/organizations` | A |
| Equipo | `team`: integrantes, invitar, cancelar y suspender | A |
| Agenda | Turnos, disponibilidad y otros calendarios | A |
| Administración general | `platform/organizations`: crear, invitar titular, suspender y reactivar | A+ |
| Google Calendar | `calendar-connection`: conectar, cambiar cómo se ve, desconectar, leer y enviar. `POST /tasks/calendar-sync`, para Cloud Scheduler | A+ |
| Completar turnos | `reconciliation`, `complete`, `unlink`, clasificar eventos | A |
| Pacientes y catálogo | Buscar, alta, ficha, servicios y abreviaturas | A |
| Pendientes | `follow-ups` | B |
| Historia y consulta | Historia, plan, borrador, cierre, correcciones y plantillas | B |
| Fotografías | Galería, captura, decisiones y copias | B |

La demo no tiene equipo ni ingreso con Google. Tampoco la conexión real con Google Calendar: tiene un Google simulado. Marca y horarios se especificarán al implementarlos: la app todavía no tiene esas pantallas.

## Reglas comunes

**Organización en la ruta.** Evita que una pestaña abierta en otra institución escriba en la equivocada y separa la
caché.

**Fechas.** Los instantes viajan en UTC. Las fechas sin hora son de la zona de la organización, nunca del dispositivo.

**Cambios simultáneos.** Cada registro trae `version` y guardar exige enviarla. Si alguien lo cambió antes, la API
responde 412 con la versión vigente y la app conserva lo escrito. Repetir un cambio que ya se aplicó no es un error.

**Reintentos.** Las altas exigen `Idempotency-Key`. Repetir la clave devuelve el mismo resultado; usarla con otros datos
da error. Se conserva 24 horas. Empezar y cerrar una consulta, o invitar, no la necesitan: repetirlas devuelve lo ya guardado. Crear un consultorio tampoco: un nombre repetido se rechaza.

**Errores** con `code`, `message` y `details`. La app decide por `code`, nunca por el texto.

| Situación | Código | Qué hace la app |
|---|---|---|
| Horario ocupado | 409 `slot_taken` | Mantiene los datos y ofrece alternativas. No se puede forzar |
| Compromiso, fuera de horario, horario pasado u otro turno ese día | 409 `availability_warning` | Pregunta y repite con `acceptWarnings` |
| Ficha parecida, u otro turno ese día al completar | 409 `possible_duplicate` | Muestra las coincidencias y deja elegir |
| Otra persona lo modificó | 412 `version_mismatch` | Muestra la versión vigente |
| Dato inválido o regla no cumplida | 422 `validation` | Señala el campo |
| Rol insuficiente, sin relación asistencial o uso de foto no autorizado | 403 `permission_denied` | Explica qué falta |
| Almacenamiento de fotos sin configurar o caído | 503 `provider_unavailable` | Lo dice y deja reintentar |
| Recurso inexistente o de otra institución | 404 `not_found` | No distingue entre ambos casos |

**Organización ajena.** Responde 403, igual que una inexistente.

## Lo que la demo simula y la API real hace distinto

| Tema | Demo | API real |
|---|---|---|
| Acceso | Se elige una cuenta, con `POST /session` | Correo y contraseña, con `POST /auth/login`; `/demo/*` no existe |
| Tomar una foto | Envía un número de ilustración | Pide una dirección con `uploads`, sube el archivo ahí y lo guarda con su `uploadId` |
| Ver una foto o copia | La respuesta es la imagen | La respuesta es `{ url, expiresAt }` |
| Google | Se sincroniza sola a los pocos segundos | Trabajo de fondo, con error y conflicto posibles |
| Turnos en Google | Ida y vuelta, con eventos de ejemplo | Solo de la app hacia Google, por ahora |
| Sin Google conectado | Todo turno pasa por «pendiente» y «al día» | `sync` no viene y la pantalla no menciona a Google |
| Historia y pendientes | Siempre disponibles | Requieren los módulos `clinical` y `follow_ups`. Sin ellos, las pantallas se ocultan y la API responde 403 |

## Datos que no salen

- Las respuestas administrativas no indican si existe historia clínica.
- El motivo de un pendiente llega solo a quien puede leer esa historia.
- Las fotos no tienen una dirección pública. La API comprueba rol, relación asistencial y, en las copias, la autorización; recién
  entonces firma una dirección para un solo archivo, que vence en 60 segundos. Quien la reciba en ese lapso puede abrirla.
- Las copias que salen de la historia no llevan ubicación, fecha ni datos del teléfono. El original sí los conserva.
- Los registros técnicos omiten nombres, teléfonos, textos de turnos y términos de búsqueda. Como la búsqueda viaja
  en la dirección, hay que excluirla también de los registros del alojamiento.
- **Teléfonos.** La app recibe el número completo en búsquedas y turnos. La guía pide mostrarlo en parte, pero eso lo
  resuelve la pantalla: recepción igual puede verlo en la ficha.
