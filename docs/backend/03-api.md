# 03 · API

El contrato está en [openapi.yaml](openapi.yaml) (OpenAPI 3.1) y describe **las 55 operaciones que usa la aplicación**.
Con `VITE_API_MODE=http`, la app deja la API simulada y llama a la real sin cambiar pantallas.

**Comprobado el 2 de enero de 2027.** Se compararon con el contrato 428 pedidos y respuestas de la API simulada: los
de las pruebas de la demo y llamadas directas a las 7 operaciones que esas pruebas no cubren. No hubo diferencias. El envío
de fotos se comparó solo en la respuesta, porque la demo no manda archivos. Los esquemas salen de los tipos y validaciones del frontend. Si
esos cambian, hay que actualizar el contrato.

## Operaciones

Salvo las de sesión, todas empiezan con `/api/v1/organizations/{orgId}`.

| Grupo | Operaciones | Entrega |
|---|---|---|
| Sesión | `POST /auth/login`, `/auth/refresh` y `/auth/logout`, `GET /session`, `GET /platform/organizations` | A |
| Agenda | Turnos, disponibilidad y otros calendarios | A |
| Completar turnos | `reconciliation`, `complete`, `unlink`, clasificar eventos | A |
| Pacientes y catálogo | Buscar, alta, ficha, servicios y abreviaturas | A |
| Pendientes | `follow-ups` | B |
| Historia y consulta | Historia, plan, borrador, cierre, correcciones y plantillas | B |
| Fotografías | Galería, captura, decisiones y copias | B |

Equipo, marca, horarios y conexiones se especificarán al implementarlos: la app todavía no tiene esas pantallas.

## Reglas comunes

**Organización en la ruta.** Evita que una pestaña abierta en otra institución escriba en la equivocada y separa la
caché.

**Fechas.** Los instantes viajan en UTC. Las fechas sin hora son de la zona de la organización, nunca del dispositivo.

**Cambios simultáneos.** Cada registro trae `version` y guardar exige enviarla. Si alguien lo cambió antes, la API
responde 412 con la versión vigente y la app conserva lo escrito. Repetir un cambio que ya se aplicó no es un error.

**Reintentos.** Las altas exigen `Idempotency-Key`. Repetir la clave devuelve el mismo resultado; usarla con otros datos
da error. Se conserva 24 horas. Empezar y cerrar una consulta no la necesitan: repetirlas devuelve lo ya guardado.

**Errores** con `code`, `message` y `details`. La app decide por `code`, nunca por el texto.

| Situación | Código | Qué hace la app |
|---|---|---|
| Horario ocupado | 409 `slot_taken` | Mantiene los datos y ofrece alternativas. No se puede forzar |
| Compromiso, fuera de horario, horario pasado u otro turno ese día | 409 `availability_warning` | Pregunta y repite con `acceptWarnings` |
| Ficha parecida, u otro turno ese día al completar | 409 `possible_duplicate` | Muestra las coincidencias y deja elegir |
| Otra persona lo modificó | 412 `version_mismatch` | Muestra la versión vigente |
| Dato inválido o regla no cumplida | 422 `validation` | Señala el campo |
| Rol insuficiente, sin relación asistencial o uso de foto no autorizado | 403 `permission_denied` | Explica qué falta |
| Recurso inexistente o de otra institución | 404 `not_found` | No distingue entre ambos casos |

**Organización ajena.** Responde 403, igual que una inexistente.

## Lo que la demo simula y la API real hace distinto

| Tema | Demo | API real |
|---|---|---|
| Acceso | Se elige una cuenta, con `POST /session` | Correo y contraseña, con `POST /auth/login`; `/demo/*` no existe |
| Fotos | Envía un número de ilustración en JSON | Recibe el archivo como `multipart/form-data` |
| Google | Se sincroniza sola a los pocos segundos | Trabajo de fondo, con error y conflicto posibles |
| Sin Google conectado | Todo turno pasa por «pendiente» y «al día» | `sync` no viene y la pantalla no menciona a Google |
| Historia y pendientes | Siempre disponibles | Requieren los módulos `clinical` y `follow_ups`. Hoy ninguna institución los tiene y las pantallas se ocultan |

## Datos que no salen

- Las respuestas administrativas no indican si existe historia clínica.
- El motivo de un pendiente llega solo a quien puede leer esa historia.
- Las fotos viajan con la sesión. No tienen una dirección pública ni quedan en caché.
- Los registros técnicos omiten nombres, teléfonos, textos de turnos y términos de búsqueda. Como la búsqueda viaja
  en la dirección, hay que excluirla también de los registros del alojamiento.
- **Teléfonos.** La app recibe el número completo en búsquedas y turnos. La guía pide mostrarlo en parte, pero eso lo
  resuelve la pantalla: recepción igual puede verlo en la ficha.
