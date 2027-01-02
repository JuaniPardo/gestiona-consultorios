# 04 · Backend y alojamiento

Precios públicos en USD, sin impuestos, consultados el 1 de enero de 2027. No se creó ninguna cuenta.

> **Propuesta del 2 de enero de 2027, sin confirmar.** Mantener PostgreSQL y el acceso en Supabase, alojar la API en Google
> Cloud Run en lugar de Fly.io y guardar las fotos en R2 con direcciones firmadas. La API ya es un contenedor estándar y
> sirve para ambos. El costo de Cloud Run no está calculado; los números de abajo son los de la propuesta original. Ver
> [qué tener en cuenta](desarrollo.md#contenedor).

## Recomendación

**Supabase Pro en San Pablo, con una API propia en TypeScript alojada en Fly.io, también en San Pablo.**

- Reúne PostgreSQL, acceso con segundo factor y archivos privados. Son las tres piezas más delicadas de construir.
- La API propia mantiene las reglas fuera del proveedor. El navegador nunca consulta la base: la API automática de
  Supabase se desactiva.
- La base es PostgreSQL estándar y se puede mudar. Lo más costoso de cambiar sería el sistema de acceso.

| Concepto | Por mes |
|---|---|
| Supabase Pro, con servidor Micro cubierto por el crédito incluido | 25 |
| Fly.io, una máquina compartida de 1 GB para API y tareas | 7 a 13 ¹ |
| Copia externa en Cloudflare R2, primeros 10 GB | 0 |
| **Total estimado** | **32 a 38** |

¹ Cuesta USD 6,70 en Virginia. San Pablo es más cara y no pude ver su precio exacto; supuse hasta el doble.

## Comparación

| | A · Supabase + Fly.io | B · Neon + Fly.io + R2 | C · Render + R2 | D · Google Cloud |
|---|---|---|---|---|
| Costo mensual | 32 a 38 | 27 a 35 ² | 26 ³ | Sin calcular para San Pablo ⁴ |
| Base en San Pablo | Sí | Sí | No: EE. UU., Alemania o Singapur | Sí |
| Acceso de usuarios | Incluido | Incluido, servicio más nuevo | A construir o contratar | Aparte |
| Archivos privados | 100 GB incluidos | R2, aparte | R2, aparte | Aparte |
| Volver a un momento exacto | +100 por 7 días | Hasta 7 días, centavos a este tamaño | 3 días | Disponible |
| Trabajo de operación | Bajo | Medio | Medio | Alto |

² Servidor mínimo de 0,25 unidades encendido todo el mes (USD 19,35), 1 GB y la máquina de Fly.io.
³ Base de 1 GB (19) y servicio web (7). Falta sumar almacenamiento de la base, a USD 0,30 por GB.
⁴ La página pública solo mostró precios de Iowa: la base compartida chica cuesta unos USD 26 allí, sin la API.

**Por qué no B.** Recupera datos mejor por menos dinero, pero suma un proveedor y deja las fotos fuera de San Pablo.
Pasa a ser la mejor opción si perder una hora de turnos resulta inaceptable y los USD 100 extra de Supabase no se
justifican.

**Por qué no C.** No tiene región sudamericana. **Por qué no D.** Exige más configuración y mantenimiento de lo que
necesita un consultorio.

## Respaldo

| | Propuesta |
|---|---|
| Copias del proveedor | Diarias, 7 días (incluidas) |
| Copia propia de la base | Cada hora, cifrada, en otro proveedor. Conservar 48 horarias, 30 diarias y 12 mensuales |
| Pérdida máxima | 1 hora |
| Recuperación | Meta de 4 horas, **a medir** con una restauración de prueba |
| Ensayo | Antes de cargar datos reales y después cada tres meses |

Dos límites de Supabase que obligan a tener la copia propia:

- Sus copias **no incluyen los archivos**, solo los datos sobre ellos. Las fotos necesitan copia aparte antes de la
  entrega B.
- Eliminar el proyecto elimina también sus copias.

La clave de cifrado se guarda fuera de ambos proveedores y debe poder usarla más de una persona.

## Crecimiento

- **Fotos.** Con 20 atenciones semanales, 8 fotos de 4 MB cada una, son unos 2,8 GB por mes. Los 100 GB incluidos
  alcanzarían cerca de tres años. Son supuestos: hay que medirlos. Después cuesta USD 0,0213 por GB.
- **Copia de las fotos** en R2: 100 GB cuestan menos de USD 2 por mes.
- **Límites.** Configurar topes de gasto o alertas de consumo en cada proveedor que los ofrezca.
- **Cuándo subir de plan.** Si se exige un contrato de cumplimiento HIPAA, Supabase lo ofrece desde el plan Team
  (USD 599 por mes) como adicional. Es una norma de EE. UU. y no la damos por aplicable en Bolivia.

## Estructura de la API

Una aplicación Node.js con módulos internos (`organizations`, `patients`, `appointments`, `integrations` y, después,
`clinical`) y un proceso de tareas. Comparte tipos con el frontend a partir de `openapi.yaml`.

Entornos separados para pruebas y producción. En pruebas solo hay datos ficticios; puede usar el plan gratuito, que se
pausa tras una semana sin uso.

## Requisitos locales por confirmar

No es asesoramiento legal. Es lo que habría que llevar a una consulta local:

- Según una nota de [Opinión](https://www.opinion.com.bo/tendencias/quien-queda-tus-datos-bolivia-todavia-tiene-ley-que-obligue-responder/20260916111314996213.html)
  de septiembre de 2026, Bolivia no tenía una ley general de protección de datos personales. Confirmar si cambió.
- El [reglamento de expediente clínico del SEDES La Paz](https://www.sedeslapaz.gob.bo/wp-content/uploads/2024/10/REGLAMENTO-DEL-MANEJO-DEL-EXPEDIENTE-CLII%C2%81NICO-PARA-EL-PRIMER-NIVEL-DE-ATENCIOI%C2%81N.pdf)
  rige para el primer nivel de atención de ese departamento, público y privado. Pide 10 años en archivo activo y
  que los sistemas impidan modificar lo ya guardado. Confirmar si aplica al consultorio o si corresponde otro.
- Alojar datos de salud en Brasil y usar proveedores de EE. UU. también debe quedar revisado.

El diseño ya congela las atenciones cerradas y no borra registros, lo que va en la misma dirección.

## Antes del primer dato real

1. Ejecutar las pruebas de `sql/` en el proveedor elegido.
2. Intentar accesos cruzados contra la API con dos organizaciones y todos los roles.
3. Restaurar una copia en un entorno aislado y medir cuánto tarda.
4. Comprobar que suspender una cuenta corta el acceso en el acto.
5. Revisar que los registros técnicos no contengan datos personales.
6. Escribir cómo volver a la agenda habitual si algo falla.

## Fuentes

[Supabase: precios](https://supabase.com/pricing) ·
[regiones](https://supabase.com/docs/guides/platform/regions) ·
[copias](https://supabase.com/docs/guides/platform/backups) ·
[sesiones](https://supabase.com/docs/guides/auth/sessions) ·
[Fly.io: precios](https://docs.fly.io/about/pricing) ·
[Neon: precios](https://neon.com/pricing.md) ·
[regiones](https://neon.com/docs/introduction/regions) ·
[Render: precios](https://render.com/pricing.md) ·
[regiones](https://render.com/docs/regions.md) ·
[Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) ·
[Google Cloud SQL](https://cloud.google.com/sql/pricing?hl=en)
