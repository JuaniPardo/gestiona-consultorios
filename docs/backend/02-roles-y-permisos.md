# 02 · Roles y permisos

Una cuenta suma los permisos de todos sus roles **en la organización activa**. Lo que no figura está denegado.
La titular de Corvera acumula `OWNER` y `DOCTOR`. Un titular sin `DOCTOR` no ve datos clínicos.

## Agenda y pacientes (entrega A)

| Permiso | Permite | Titular | Médico | Recepción |
|---|---|:-:|:-:|:-:|
| `appointments.read` | Ver agenda y disponibilidad | Sí | Sí | Sí |
| `appointments.write` | Reservar, mover, cancelar, confirmar, registrar llegada, ausencia y seña | Sí | Sí | Sí |
| `appointments.reconcile` | Completar turnos, deshacer, clasificar eventos y editar abreviaturas | Sí | Sí | Sí |
| `patients.read` | Buscar y ver la ficha administrativa, también la foto de perfil | Sí | Sí | Sí |
| `patients.write` | Alta y edición administrativa | Sí | Sí | Sí |
| `patient_avatars.write` | Agregar, cambiar o quitar la foto de perfil | Sí | Sí | — |
| `contact.manage` | Registrar contacto y coordinar recordatorios | Sí | Sí | Sí |

La seña y su monto son datos de la agenda. No habilitan a registrar cobros ni a ver finanzas, que siguen siendo permisos
aparte del módulo futuro.

## Administración

| Permiso | Permite | Super admin | Titular | Médico | Recepción |
|---|---|:-:|:-:|:-:|:-:|
| `platform.organizations.manage` | Crear o suspender instituciones, invitar titular | Sí | — | — | — |
| `platform.modules.manage` | Habilitar módulos para una institución | Sí | — | — | — |
| `team.manage` | Invitar, suspender y asignar roles | — | Sí | — | — |
| `branding.manage` | Marca | — | Sí | — | — |
| `settings.manage` | Horarios y catálogo | — | Sí | — | — |
| `connections.manage` | Conectar calendarios y encender módulos | — | Sí | — | — |
| `audit.read` | Consultar el registro de cambios | — | Sí | — | — |

`settings.manage` y `audit.read` todavía no están en la demo. El segundo tampoco está en la guía; se propone para el
titular. El registro guarda solo nombres de campos en los cambios
clínicos, sin su contenido.

## Consulta (entrega B)

| Permiso | Permite | Titular | Médico | Recepción |
|---|---|:-:|:-:|:-:|
| `clinical_records.read` | Historia, antecedentes y planes | — | Sí ¹ | — |
| `clinical_records.write` | Atenciones y enmiendas | — | Sí ¹ | — |
| `clinical_photos.read` / `.write` | Originales y miniaturas | — | Sí ¹ | — |
| `image_consents.manage` | Registrar qué usos autorizó la paciente | — | Sí ¹ | — |
| `follow_ups.coordinate` | Tarea administrativa, sin motivo clínico | Sí | Sí | Sí |
| `payments.create`, `finances.read` | Futuro, con el módulo encendido | Según la guía | Según la guía | Según la guía |

¹ Además requiere **relación asistencial** con esa paciente.

## Relación asistencial

Una médica accede si se cumple al menos una condición:

1. Tiene un turno no cancelado con esa paciente. Si el turno estaba mal vinculado, el acceso desaparece al corregirlo.
2. Registró una visita de esa paciente, abierta o cerrada.
3. Se habilitó para atenderla sin turno previo, con motivo.
4. Una colega con acceso se lo compartió, con motivo y vencimiento opcional.

En la condición 3 la médica se habilita a sí misma. Es intencional, para no frenar una atención, y queda en el
registro. Esta política debe confirmarla la médica titular antes de sumar otra profesional. La condición 4 está en la base, pero la demo no tiene pantalla para compartir.

## Escaladas que se bloquean

| Intento | Respuesta |
|---|---|
| El titular se asigna `DOCTOR` | La base lo rechaza: nadie cambia sus propios roles |
| Alguien acepta una invitación que emitió | Rechazado; además el correo debe coincidir |
| Entra con Google una cuenta que nadie invitó | 403, y no queda registrada en la app |
| Se usa una invitación vencida, cancelada, o de quien ya no es titular | Rechazada |
| Un titular se suspende a sí mismo | Rechazado: siempre queda alguien que administre |
| El super admin se invita a un consultorio que creó | Rechazado: nadie acepta una invitación que emitió |
| El super admin suma una titular a un consultorio en marcha | La API y la base lo rechazan: solo invita mientras nadie lo administra |
| Alguien se da el rol de super admin desde la app | Ningún usuario de la app puede escribirlo; se asigna desde la base |
| El super admin consulta pacientes | Su usuario de base no tiene permiso sobre esas tablas |
| Recepción abre una foto por enlace directo | La API verifica rol y relación antes de entregar una dirección, que vence en un minuto |
| Alguien pide un recurso de otra institución | Responde igual que si no existiera |
| Alguien cambia la dirección firmada para ver otra foto | El almacenamiento la rechaza: la firma vale para un solo archivo |
| Se saca una copia de foto sin autorización vigente | La API y la base lo rechazan |

**Riesgo que queda.** Un titular podría invitarse como médico con otro correo. La base no puede detectarlo. Se
mitiga registrando la invitación y avisando por correo al resto de los titulares y médicos.

El rol médico de quien es titular se define en la invitación inicial que emite la plataforma.

## Dónde se controla

| Control | API | Base |
|---|:-:|:-:|
| Organización y membresía activa | Sí | Sí |
| Datos clínicos: rol y relación asistencial | Sí | Sí |
| Equipo, configuración, conexiones y auditoría: solo titular | Sí | Sí |
| Permisos finos de agenda y pacientes | Sí | No; hoy los tres roles tienen los mismos |
| Módulo encendido | Sí | Solo en tareas de fondo |
| Pendientes visibles según responsable | Sí | Solo el motivo clínico |
| Título de calendarios privados | Sí | Sí |

Los roles futuros de la guía (`MANAGER`, `ASSISTANT` y otros) no se crean hasta implementarlos. **Al sumar un rol sin
acceso a la agenda, habrá que restringir también en la base**, porque hoy alcanza con ser integrante activo.

## Sesión

- Titular y médicos con segundo factor; recomendado también para recepción.
- Cierre por inactividad y revocación inmediata al suspender la membresía.
- Al cambiar de organización, la app descarta caché y vistas de la anterior.
