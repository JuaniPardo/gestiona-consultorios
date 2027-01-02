# 01 · Modelo de datos

El esquema de la entrega A está en [server/migrations/](../../server/migrations); el de las siguientes, en [sql/](sql/). Este documento explica las decisiones.

```mermaid
erDiagram
  organizations ||--o{ memberships : tiene
  users ||--o{ memberships : pertenece
  memberships ||--o{ membership_roles : acumula
  memberships |o--o| professionals : "puede ser"
  organizations ||--o{ patients : registra
  professionals ||--o{ appointments : atiende
  patients |o--o{ appointments : "opcional"
  services |o--o{ appointments : "opcional"
  appointments ||--o{ calendar_links : "evento de Google"
  appointments |o--o{ encounters : "entrega B"
  patients ||--o{ encounters : "entrega B"
  encounters ||--o{ encounter_versions : "borrador y enmiendas"
  encounters ||--o{ photos : documenta
```

## Aislamiento por organización

Cuatro barreras independientes:

1. **La API** comprueba sesión, membresía, permiso y módulo en cada pedido.
2. **Políticas por fila (RLS).** La API abre una transacción y fija usuario y organización con `SET LOCAL`. La base
   busca una membresía activa. Si no la encuentra, no devuelve ninguna fila. Suspender a alguien corta el acceso
   en el pedido siguiente, aunque su sesión siga vigente.
3. **Claves compuestas.** Las relaciones incluyen la organización, así que un turno no puede apuntar a una paciente
   de otra institución.
4. **Usuarios de base separados**, ninguno dueño de tablas ni con permiso para saltear RLS:

| Usuario | Lo usa | Alcance |
|---|---|---|
| `app_api` | La API | Según membresía y rol |
| `app_worker` | Tareas de fondo | Una organización por tarea; sin acceso clínico |
| `app_platform` | Administración de plataforma | Instituciones, módulos e invitaciones; sin pacientes ni turnos |
| `app_owner` | Migraciones | No lo usa la aplicación |

**Límite.** La base confía en el usuario que le informa la API. Quien tome control total de la API podría hacerse
pasar por otra persona. RLS protege de consultas mal escritas, no de un servidor comprometido.

Archivos, caché, exportaciones y tareas también llevan la organización en su clave o ruta.

## Turnos

**Bloqueos y turnos pueden compartir tabla** para que la base impida encimarlos. La restricción compara profesional e
intervalo; los contiguos sí entran. La app todavía no crea bloqueos propios: clasifica como bloqueo un evento de Google,
y en ese caso la API comprueba el horario.

**Los estados son independientes:** completitud, confirmación, atención, sincronización y seña. La completitud
se calcula; completar o señar un turno nunca lo confirma.

| Regla de la guía | Cómo la aplica la base |
|---|---|
| Reserva con texto libre, sin ficha ficticia | `patient_id` y `service_id` opcionales; `original_text` no se puede pisar |
| Completar es un acto humano | «Completo» exige paciente, servicio y `completed_at` |
| Mover exige reconfirmar | Si cambia el inicio, «confirmada» vuelve a «pendiente» |
| Una confirmación no pasa a otra paciente | Cambiar la paciente vinculada la borra |
| Nadie pisa cambios ajenos | `version` sube en cada cambio y se exige al guardar |
| Reintentar no duplica | Clave única por intento en `idempotency_keys` |
| Nada se borra | Cancelar conserva el turno; la aplicación no tiene permiso de borrado |

**Reservas de Google encimadas.** Rechazarlas perdería información y aceptarlas habilitaría dobles reservas. Se
guardan con `overlap_review` y quedan pendientes de resolver. Solo la importación puede poner esa marca.

**Seña.** El consultorio reserva con seña, así que cada turno registra «Sin seña» o «Señado», cuándo se marcó, quién
lo hizo y el monto. El monto es opcional, para no frenar la reserva, y se guarda en centavos de la moneda de la
organización. No puede haber monto sin seña; volver a «Sin seña» lo borra y el cambio queda en la auditoría. «Sin seña» es el valor inicial, también para lo importado de Google: significa que nadie la registró. La seña
se conserva al mover, completar, cambiar la paciente o cancelar, y se puede corregir. No se deduce del texto ni se
envía a Google.

**Propuesto, sin confirmar:** medio de pago, devolución, y qué pasa con una reserva que no se seña (por
ejemplo, un plazo para liberar el horario). El diseño de hoy no lo incluye ni bloquea nada por falta de seña.

**Profesional provisorio.** La reserva rápida toma a la profesional del calendario o de la pantalla abierta. Se
valida al completar el turno.

## Pacientes

- Solo el nombre es obligatorio. El teléfono **no es único**, porque hay teléfonos compartidos.
- La búsqueda ignora tildes, mayúsculas y formato del teléfono.
- El mismo teléfono en dos centros no vincula fichas.
- `admin_note` es administrativa y la ve recepción. La pantalla debe aclarar que no lleva datos clínicos.
- Unificar fichas duplicadas queda para más adelante. Mientras tanto se previene avisando antes de crear.

## Google y otros calendarios

- Un evento se identifica por calendario, identificador y ocurrencia. Recibirlo diez veces actualiza un solo vínculo.
- El **título original se conserva en la app** aunque Google muestre la versión reducida.
- `last_common` guarda la última copia acordada. Permite combinar cambios distintos y detectar los incompatibles.
- Un evento suelto del consultorio se clasifica como bloqueo o pasa a ser un turno, y se puede deshacer.
- De los calendarios personales, el equipo ve solo el intervalo. El título queda en otra tabla que lee su dueño.
- Los tokens van a un gestor de secretos; la base guarda una referencia.
- **Sin iCloud por ahora.** La investigación de integraciones no encontró una forma oficial de leer solo el
  calendario familiar. El diseño admite avisar que esa fuente no fue consultada.

## Módulos y eventos

Un cambio de turno guarda su evento en la misma transacción. Cada módulo encendido recibe su propia entrega y
reintenta por separado. Un módulo apagado no recibe tareas nuevas ni ejecuta las pendientes. Al reactivarlo hay
que descartar las vencidas antes de procesar.

Los eventos llevan identificadores, no datos personales.

## Historia y fotos (entrega B)

- **Esquema `clinical` separado**, con permisos propios.
- **Borrador y cierre.** Hay una sola consulta abierta por médica y paciente, y se puede descartar. Al cerrar, la atención se congela. Cada corrección crea una versión nueva con motivo.
- **Planes por revisiones.** Cada paso se marca como conversado, acordado o realizado.
- **Seguimiento dividido.** Recepción ve el tipo y la fecha; el motivo clínico queda en otra tabla.
- **Fotos.** El original no se modifica y se guarda su huella digital. Una foto no puede adjuntarse a la visita de
  otra paciente. Si se guardó por error, se anula con motivo y deja de entregarse.
- **Permisos de uso por finalidad.** Cada decisión cubre todas las fotos, una visita o fotos elegidas. Vale la última que
  alcanza a la foto. Sin registro no hay autorización, y la base no deja registrar una copia sin ella.
- **Alertas** en texto libre. Retirar una conserva quién y cuándo.

- **Archivos.** La base no guarda imágenes ni direcciones, solo la ficha de cada foto. La fila aparece recién cuando la API recibió
  y comprobó la imagen.
- **Registro de lecturas.** Abrir una historia, una galería o un original queda anotado con quién y cuándo, una vez por hora.

### «Todas las fotos»

**Supuesto sin validar:** autorizar todas incluye las que se tomen después. Para cambiarlo alcanza con poner en `false`
`ALL_PHOTOS_INCLUDE_FUTURE`, en `src/modules/photos/domain/consent.ts`: cambian los textos y las autorizaciones nuevas. Cada
decisión guarda con qué regla se registró (`includes_future`), así que lo ya autorizado no cambia de alcance. Un rechazo o
una revocación general siempre alcanzan también a las próximas.

## Propuesto, sin validar con la médica titular

Está en [04-propuesto-sin-validar.sql](sql/04-propuesto-sin-validar.sql), aparte para poder descartarlo:

| Agregado | Propuesta | Qué preguntarle |
|---|---|---|
| Consentimiento informado | Por procedimiento, con versión del texto y documento. Separado del uso de fotos | ¿Qué procedimientos lo requieren? ¿Cómo lo firma hoy? |
| Alergias y contraindicaciones | Sumar tipo y gravedad a las alertas; distinguir «no tiene» de «no se preguntó» | ¿Cuáles deben verse siempre? |
| Lote en inyectables | Obligatorio; hoy es opcional. Permite buscar a quiénes se aplicó un lote | ¿Lo anota hoy? ¿Qué hace si no lo tiene a mano? |
| Complicaciones | Vinculadas a la atención que las originó | ¿Cuáles registra y cómo las sigue? |

## Cómo probarlo

`sql/probar.sh` crea una base temporal, aplica las migraciones y el diseño pendiente, ejecuta 77 comprobaciones y la borra. Requiere un
PostgreSQL 16 **local de prueba** con `psql` y un superusuario. Se ejecutó completo en PostgreSQL 16; falta repetirlo
en el proveedor elegido y probar volumen. Los pedidos simultáneos se prueban en `server/test`.
