# Backend

Etapa P0 de la guía de producto (secciones 06 a 13, 17 y 18, pendiente V06). Precios consultados el 1 de enero de 2027.

**Estado.** Las entregas A y B están construidas en [`server/`](../../server): ingreso, permisos, pacientes, agenda con
seña, «Completar turnos», historia, plan, consulta, pendientes y fotos. Se probaron en local con datos ficticios, las
fotos contra un emulador de R2. Los turnos se copian a Google Calendar; leer de Google y WhatsApp siguen siendo diseño. Para probarla: [desarrollo.md](desarrollo.md).

## Resumen

- **Una base PostgreSQL compartida, separada por organización.** Cada fila lleva su organización y la base
  rechaza por sí misma lecturas y vínculos cruzados, aunque la API tenga un error.
- **La base impide la doble reserva**, también cuando dos personas guardan a la vez.
- **Lo clínico vive aparte.** Ni la plataforma ni el titular por ser titular pueden leerlo. Hace falta rol
  médico y relación asistencial con esa paciente.
- **Alojamiento recomendado:** Supabase Pro en San Pablo para base, acceso y archivos, más una API propia en
  Fly.io en la misma ciudad. Entre **USD 32 y 38 por mes** estimados, sin impuestos. Después se
  eligió Cloud Run en lugar de Fly.io: [04](04-backend-y-alojamiento.md).
- **El primer piloto usa solo agenda y pacientes.** Historia y fotos quedan diseñadas y se agregan después sin
  rehacer lo anterior.

## Documentos

| Documento | Contenido |
|---|---|
| [01 · Modelo de datos](01-modelo-de-datos.md) | Entidades, aislamiento y reglas que aplica la base |
| [02 · Roles y permisos](02-roles-y-permisos.md) | Matriz por acción y dónde se controla |
| [03 · API](03-api.md) | Reglas comunes; el contrato está en [openapi.yaml](openapi.yaml) y coincide con lo que usa la demo |
| [04 · Backend y alojamiento](04-backend-y-alojamiento.md) | Opciones, costos, respaldo y recomendación |
| [Desarrollo](desarrollo.md) | Cómo correrla, probarla y qué falta antes de usarla con datos reales |
| [server/migrations/](../../server/migrations) | Esquema real de las entregas A y B |
| [sql/](sql/) | Diseño de las entregas siguientes y pruebas de la base |

## Entregas

| Entrega | Incluye | Archivos |
|---|---|---|
| A · Piloto de agenda | Organización, equipo, pacientes (ficha administrativa), turnos, bloqueos, «Completar turnos», auditoría | `01` |
| A+ · Google | Hecho: copiar los turnos en Google. Falta: importar y vincular lo que se escribe allá | `server/migrations/0006` y `02` |
| B · Consulta | Historia, plan, seguimientos y fotos | `server/migrations/0003` |
| Propuesto | Consentimiento informado, alergias, lote y complicaciones | `04`, **sin validar con la médica titular** |

Para que el piloto no obligue a cargar dos veces, conviene sumar la lectura de Google (P1) antes de empezar a
usarlo con turnos reales.

## Decisiones pendientes

| Decisión | Quién | Propuesta incluida en el diseño |
|---|---|---|
| Presupuesto mensual | Juan | Proveedores elegidos: Supabase, Cloud Run y R2 |
| Cuánta información se acepta perder ante una falla | Juan | Hasta 1 hora, con copia propia cada hora |
| Acceso clínico entre profesionales | Médica titular | Cada una ve a quienes atiende; habilitarse sin turno o compartir exige un motivo |
| Perfil «Ampliado» de Google | Juan | No incluirlo: muestra tratamiento y teléfono. Se puede agregar después |
| Seña: medio de pago, devolución y plazo para señar | Juan | Por ahora se registra si se señó y el monto |
| Agregados clínicos (`04`) | Médica titular | No están en la entrega B. Revisarlos con ella antes de usar la historia con datos reales |
| Si autorizar «todas las fotos» incluye las futuras | Médica titular | Sí, por ahora. Se cambia en [un solo lugar](01-modelo-de-datos.md#todas-las-fotos) |
| Conservación y tratamiento de datos de salud | Asesoría local | Ver [requisitos por confirmar](04-backend-y-alojamiento.md#requisitos-locales-por-confirmar) |
