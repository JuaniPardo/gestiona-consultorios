# 03 · API de agenda y pacientes

El contrato está en [openapi.yaml](openapi.yaml) (OpenAPI 3.1). Puede servir de base para los datos simulados de la
demo, así el cambio a la API real no rehace pantallas.

## Operaciones

Salvo `/me`, todas empiezan con `/api/v1/organizations/{organizationId}`.

| Operación | Uso |
|---|---|
| `GET /me` | Organizaciones, roles y permisos de la sesión |
| `GET /availability` | Huecos libres y advertencias |
| `GET /appointments` | Agenda por período y lista de «Completar turnos» |
| `POST /appointments` | Reserva rápida, completa o bloqueo |
| `GET` `PATCH /appointments/{id}` | Ver, mover, cambiar duración, anotar o registrar la seña |
| `POST /appointments/{id}/complete` | Vincular o crear paciente y validar servicio |
| `POST /appointments/{id}/unlink` | Deshacer esa vinculación |
| `PUT /appointments/{id}/confirmation` | Registrar la respuesta de la paciente |
| `PUT /appointments/{id}/attendance` | Llegada, consulta, ausencia o cancelación |
| `GET` `POST /patients` | Buscar y alta mínima |
| `GET` `PATCH /patients/{id}` | Ficha administrativa |
| `GET /patients/{id}/appointments` | Turnos de una paciente |
| `GET /professionals`, `GET /services` | Opciones de los formularios |

Equipo, configuración y conexiones se especificarán al implementarlos.

## Reglas comunes

**Organización en la ruta.** Evita que una pestaña abierta en otra institución escriba en la equivocada y separa la
caché.

**Fechas** con desplazamiento horario. La app las muestra en la zona de la organización, no en la del dispositivo.

**Cambios simultáneos.** Cada lectura trae `version`. Guardar exige enviarla en `If-Match`. Si alguien cambió el
turno antes, la API responde 412 con la versión vigente y la app conserva lo escrito.

**Reintentos.** Crear y completar exigen `Idempotency-Key`. Repetir la misma clave devuelve el mismo resultado;
usarla con otros datos da error. Se conserva 24 horas.

**Errores** en formato RFC 9457. La app decide por `code`, nunca por el texto.

| Situación | Código | Qué hace la app |
|---|---|---|
| Horario ocupado | 409 `slot_taken` | Mantiene los datos y ofrece `alternatives`. No se puede forzar |
| Compromiso que solo advierte, o fuente sin consultar | 409 `availability_warning` | Pregunta y repite con `acknowledgedWarnings` |
| Ficha parecida | 409 `possible_duplicate` | Muestra `candidates`; puede usar una o crear igual |
| Otra persona lo modificó | 412 `version_mismatch` | Muestra ambas versiones |
| Rol insuficiente | 403 `permission_denied` | Explica que falta permiso |
| Inexistente o de otra institución | 404 `not_found` | No distingue entre ambos casos |

## Recorridos

**Mensaje a reserva.** `GET /availability` → elegir hueco → `POST /appointments` con texto libre. La base vuelve a
comprobar el horario al guardar.

**Completar turnos.** `GET /appointments?completeness=basic,identified&include=suggestions` → elegir en la fila →
`POST …/complete`. Cada fila se guarda sola, para que un error no arrastre a las demás. Las
sugerencias salen del texto, el teléfono y el diccionario, nunca de antecedentes.

**Sin conexión.** El piloto no reserva sin conexión. La app guarda el borrador y permite reintentar con la misma clave.

## Datos que no salen

- Búsquedas y listas muestran el teléfono enmascarado. Solo la ficha lo trae completo.
- Las respuestas administrativas no indican si existe historia clínica.
- Los registros técnicos omiten nombres, teléfonos, textos de turnos y términos de búsqueda. Como la búsqueda viaja
  en la dirección, hay que excluirla también de los registros del alojamiento.
