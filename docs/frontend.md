# Frontend: cómo está armado y cómo sumar un módulo

## Estructura

| Carpeta | Contenido |
|---|---|
| `src/app` | Rutas, navegación, acceso y controles de la demo |
| `src/core` | Sesión, permisos, organización, tema, fechas, borradores y cliente HTTP |
| `src/modules/<módulo>` | `types`, `schemas`, `service` (HTTP y consultas), `domain` (reglas puras), componentes y páginas |
| `src/shared` | Componentes sin reglas de negocio |
| `src/mocks` | API simulada: base local, datos de ejemplo y handlers |

Los módulos pueden usar `core` y `shared`. Nada fuera de `mocks` importa de `mocks`, salvo `core/http/transport.ts`, que
elige entre la API simulada y la real, y `server/src/seed.ts`, que carga los mismos ejemplos.

## De la pantalla a los datos

Pantalla → hook de `service.ts` → `request()` → transporte → handler.

Con `VITE_API_MODE=http` el transporte usa `fetch`. En la demo ejecuta los handlers de MSW **dentro de la página, sin su
service worker**, porque la app instalable ya necesita el suyo y solo puede haber uno.

El contrato es `docs/backend/openapi.yaml`. Si cambia un tipo, un esquema o una ruta, actualizarlo ahí también. Lo que la
demo simula distinto está en `docs/backend/03-api.md`.

## Reglas que conviene no romper

- **Fechas.** Los turnos viajan en UTC. Mostrar y calcular siempre con `organization.timezone` y `core/time.ts`.
- **Permisos.** `useOrganization().can('…')` para mostrar; `authorize()` en cada handler para decidir. Suma rol y módulo
  encendido (`canIn`).
- **Dos versiones.** La demo es la compilación normal. Con `VITE_API_MODE=http` (`npm run build:app`) se usa la API real y no se
  incluye la simulada. Lo que solo existe en la demo se muestra con `IS_DEMO`.
- **Reglas compartidas.** `modules/*/domain` y `schemas` los usan también la API simulada y la real. Un cambio ahí vale para ambas.
- **Caché.** Toda clave empieza con `orgKeys`, así nada se mezcla entre organizaciones.
- **Agenda al día.** Con la API real los turnos se piden de nuevo cada 10 segundos mientras la pantalla está a la vista. `RefreshButton` lo hace
  a pedido, también en la demo. Si una actualización falla, se avisa y se sigue viendo lo último que llegó (`blockingError`).
- **Altas.** Generar la clave de idempotencia al abrir el formulario y repetirla en cada reintento. Ante un corte
  (`network`) bloquear los campos y ofrecer solo «Reintentar»: la misma clave con otros datos se rechaza.
- **Cambios.** Enviar `version`. Un `version_mismatch` trae la versión vigente en `details.current`.
- **Borradores.** `useDraft(draftKey('…'), inicial)` guarda en cada cambio y vence a las 12 horas. Solo para datos
  administrativos, nunca clínicos.
- **Identidad.** Lo elegido y sin guardar recuerda qué paciente tenía el turno (`overPatientId`); si cambió, no vale.
  Cambiar la paciente descarta la confirmación. Un turno sin texto no puede quedarse sin paciente.
- **Dos turnos el mismo día.** Reservar, mover o vincular avisa con `availability_warning` (`same_patient`).
- **Marca.** Usar `brand`, `success`, `warning`, `danger`, `info` y las variables `--gc-*`. Ningún color fijo.
- **Logos.** Cada institución guarda los suyos en `public/brands/<slug>/` y los nombra en `branding.assets`. Si falta uno, se
  muestra el nombre escrito o el icono neutro. El icono al instalar la app (`public/icons`) es uno solo por publicación.
- **Completitud.** Se calcula con `completenessOf`. Completar un turno no confirma la asistencia.

## Historia clínica

- **Acceso.** Hace falta rol médico y relación asistencial: un turno propio no cancelado, una visita propia o una
  autorización con motivo. Cada solicitud lo comprueba. El resto del equipo ve solo los datos administrativos.
- **Plan.** Cada cambio crea una revisión y conserva las anteriores. Un paso es conversado, acordado o realizado.
  «Realizado» exige elegir una visita con un procedimiento registrado. Acordar no reserva ni crea pendientes.
- **Lo escrito en un panel sin guardar** queda solo en memoria, y se recupera si se cierra el panel sin querer. No usar `useDraft` con contenido clínico.
- **Todavía no está:** corregir el resumen anterior al sistema.

## Registro de la consulta y pendientes

- **Dos tablas, un id.** `encounterDrafts` tiene la consulta abierta y `encounters` la cerrada. Al cerrar, el id se
  conserva: lo que apunte a la visita sirve desde el borrador.
- **Autoguardado.** `Autosaver` guarda de a un pedido, reintenta y se detiene si otra ventana cambió lo mismo. El
  borrador va a la API, nunca a `useDraft`.
- **Plantillas y repetir.** Proponen zonas y productos, sin marcar zonas ni cargar cantidades. Lo copiado de otra visita
  muestra la cantidad anterior y exige confirmar la revisión.
- **Cerrar** pide una de tres salidas y guarda todo junto o nada. `checkContent` decide qué falta, en pantalla y en la API.
- **Corregir.** La visita cerrada no se modifica. Cada corrección guarda el contenido completo y su motivo; leer siempre
  con `applyAmendments` o `encountersOf`.
- **Pendientes.** Agendar al cerrar también crea un pendiente unido al turno: si el turno se cancela, vuelve a la bandeja.
  Ese estado se calcula al leer. Para agendar uno, pasar `followUpId` a `openBooking`.
- **Recepción** ve los pendientes que tiene a cargo alguien sin rol médico, sin el motivo. La API no lo envía.
- **Descartar.** Un módulo que guarde algo de la visita suma su control en `assertDiscardable`.

## Fotografías y autorizaciones

- **Sin fotos reales.** La demo es pública: la API simulada recibe qué ilustración dibujar (`variant`), nunca un archivo.
  Con la API real, `savePhoto` sube el archivo del celular. Todo lo que la distingue de la demo depende de `IS_DEMO`.
- **Acceso.** Originales y miniaturas exigen rol médico y relación asistencial en cada pedido. La demo los
  entrega con la sesión; la API real, con una dirección que vence en un minuto (`privateImage`). Se muestran desde la memoria de la pestaña.
- **Usos.** Cada decisión agrega una fila. Para una foto vale la última que la alcanza (`permissionFor`), y solo
  «autorizado» y vigente habilita. Un rechazo o una revocación general anulan los permisos puntuales anteriores.
- **Salidas.** Toda copia pasa por `POST …/photos/:id/copies`, que comprueba el permiso y deja constancia. Cualquier
  formato o edición futura debe salir por ahí.
- **Captura.** La vinculación dura 10 minutos y es de una sola visita. El celular confirma paciente y visita; si caduca,
  confirma de nuevo; si se abre otra visita, la anterior deja de recibir. Con la API real también se elige de la galería: la pantalla
  propone el día que trae la foto (`readTakenOn`) o lo pide, porque la comparación de antes y después se ordena por esa fecha. En la demo el celular es otra pestaña; en la real, se lee un código.
- **Visitas.** `visitsOf`, en `mocks/handlers/photos.ts`, es el único lugar que las lee: cerradas ya corregidas y abiertas. Con fotos, una
  consulta abierta no se puede descartar.
- **Anular.** Una foto guardada por error se anula con motivo: no se borra, pero la API deja de entregar la imagen y sus
  copias. `findPhoto` y `photosOf` ya la excluyen.

## Recorridos automáticos

`npm run test:e2e` prueba en tamaño iPhone y MacBook los recorridos U01 a U09 de la guía (`e2e/guia.spec.ts`) y los
errores críticos (`e2e/cuidados.spec.ts` y `e2e/consulta.spec.ts`), y las fotos (`e2e/fotos.spec.ts`). La fecha está fija en el 6 de enero de 2027. GitHub los corre también en
WebKit, el motor de Safari; eso no reemplaza la prueba en los equipos reales.

## Sumar un módulo

1. Crear `src/modules/<módulo>` con tipos, esquemas y servicio.
2. Crear `src/mocks/handlers/<módulo>.ts` y sumarlo a `handlers/index.ts`.
3. Si guarda datos nuevos, agregar las tablas en `mocks/db.ts` con una versión nueva de Dexie y subir `SEED_VERSION`.
4. Sumar la ruta en `app/routes.tsx` y, si va en el menú, en `app/navigation.ts` con su permiso.

## Piezas para reutilizar

| Pieza | Uso |
|---|---|
| `useBooking().openBooking({ patient, date, time })` | Abrir la reserva rápida desde cualquier pantalla |
| `AppointmentSheet` | Ver, mover, completar o cancelar un turno |
| `PatientSelector`, `PatientForm` | Elegir, crear o editar una paciente |
| `SlotPicker`, `SaveIssue` | Elegir horario y resolver conflictos al guardar |
| `AgendaTabs`, `useWeek`, `WeekNav` | Cambiar de vista y de semana; la fecha vive en `?fecha=` |
| `StartEncounterButton` | Empezar o retomar la consulta de una paciente |
| `interpretText` | Separar «María Botox» en persona y servicio |

## Completar turnos y Google simulado

- **Sugerencias.** `suggest` propone paciente solo si hay una única coincidencia. Nada se vincula sin validar.
- **Google.** Un turno tiene un solo evento. `applyToGoogle` compara antes de escribir, así repetir un envío no suma
  cambios. Solo un turno completo enriquece el evento.
- **Título en Google, supuesto por confirmar.** La app conserva el texto original y Google muestra «María F. ·
  Pendiente». Se cambia en `GOOGLE_PROFILE`, en `reconciliation/domain/googleProjection.ts`.
- **Bloqueos.** Siguen siendo eventos del calendario, clasificados como bloqueo. Crear una ficha y completar el turno son dos
  pasos.
- **Seña.** `deposit` dice si la reserva está señada (`received`) o no (`pending`). Es independiente de la confirmación,
  sigue al turno aunque se mueva o se corrija la paciente, y no viaja a Google. El monto
  (`depositAmountCents`, en centavos) es opcional y solo existe si está señado. No guarda medio de pago.
- **Semana.** FullCalendar 6, solo con sus complementos de licencia MIT. Recibe la hora escrita del consultorio
  (`calendarTime.ts`), por eso no depende de la zona de la MacBook.

## Horario de atención

Lunes a viernes de 9:00 a 17:00 y sábados de 9:00 a 12:00, confirmado por el consultorio. Está en `CORVERA_HOURS`.

## Supuestos de la demo

- Catálogo, duraciones y abreviaturas de ejemplo.
- Los teléfonos empiezan con 5 para que no puedan pertenecer a una persona real.
- El próximo lunes trae las cuatro reservas de ejemplo de «Completar turnos».
- Visitas, cantidades, indicaciones y alertas de ejemplo son inventadas; no sirven como referencia clínica.
- El recorrido completo está en María Fernández, teléfono 5012 3456.
- Hay un solo plan vigente por paciente. Si hacen falta varios en paralelo, hay que sumarlo.
- «Todas las fotos» en una autorización incluye las que se tomen después. Se cambia con `ALL_PHOTOS_INCLUDE_FUTURE`.
- Se pueden tomar fotos aunque falte registrar el fundamento de la documentación clínica: se muestra, no bloquea.
- Se pueden sumar fotos a una visita pasada, con aviso de que no es de hoy.
- Plazos, tipos de seguimiento y plantillas son propuestas. El lote es opcional y las alertas son texto libre.
- La médica puede abrir la historia de una paciente sin turno indicando el motivo. Falta que lo confirme la titular.
