import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { addPatient, admin, app, as, at, call, createOrganization, createUser, jpeg, newKey, takePhoto, visit, type Member, type TestOrganization } from './harness'

let corvera: TestOrganization
let aurora: TestOrganization
let titular: Member
let recepcion: Member
let administradora: Member
let ajena: Member
let plataforma: Awaited<ReturnType<typeof createUser>>
let paciente: { id: string }
let servicio: string
let turno: { id: string }
let pacienteAjena: { id: string }
let servicioAjeno: string
let turnoAjeno: { id: string }
let colega: Member
let visita: { id: string; outcome: { followUpId?: string } }
let foto: { id: string }
let copia: { id: string }
let vinculo: { id: string }

/** Cuántas filas clínicas hay de la paciente: un intento rechazado no puede cambiar nada. */
const clinicalRows = async () => {
  const counts: Record<string, number> = {}
  for (const table of ['encounters', 'encounter_versions', 'plan_revisions', 'initial_summaries', 'clinical_alerts', 'photos', 'photo_copies', 'image_use_decisions', 'access_grants', 'capture_links']) {
    counts[table] = (await admin.query(`SELECT count(*)::int AS n FROM clinical.${table} WHERE patient_id = $1`, [paciente.id])).rows[0].n
  }
  return counts
}

const reservation = (professionalId: string, extra = {}) => ({
  professionalId, start: at('09:00'), end: at('09:30'), originalText: 'María Botox', ...extra,
})

beforeAll(async () => {
  corvera = await createOrganization('Corvera')
  aurora = await createOrganization('Aurora')
  titular = await corvera.member('titular', ['OWNER', 'DOCTOR'])
  recepcion = await corvera.member('recepcion', ['RECEPTIONIST'])
  administradora = await corvera.member('administradora', ['OWNER'])
  ajena = await aurora.member('ajena', ['OWNER', 'DOCTOR'])
  plataforma = await createUser('plataforma')
  await admin.query("INSERT INTO platform_role_assignments VALUES ($1, 'SUPER_ADMIN')", [plataforma.userId])
  servicio = await corvera.service('Control')
  servicioAjeno = await aurora.service('Control')
  paciente = await addPatient(corvera, titular.token, { firstName: 'María', phone: '50123456' })
  pacienteAjena = await addPatient(aurora, ajena.token, { firstName: 'Secreta', lastName: 'Ajena', phone: '50123456' })
  turno = (await call('POST', corvera.path('/appointments'), { token: titular.token, key: newKey(), body: reservation(titular.professionalId!) })).body
  turnoAjeno = (await call('POST', aurora.path('/appointments'), {
    token: ajena.token, key: newKey(), body: reservation(ajena.professionalId!, { patientId: pacienteAjena.id }),
  })).body

  colega = await corvera.member('colega', ['DOCTOR'])
  const medica = as(corvera, titular)
  await medica.post(`/patients/${paciente.id}/access-grants`, { reason: 'Llegó sin turno' })
  visita = await visit(medica, paciente.id, {
    outcome: { type: 'follow_up', kind: 'control', reason: 'Ver evolución', reviewOn: '2030-02-01', responsibleUserId: recepcion.userId },
  })
  ;({ foto, vinculo } = await takePhoto(medica, paciente.id, visita.id))
  await medica.post(`/patients/${paciente.id}/image-decisions`, { use: 'teaching', decision: 'granted', scope: { kind: 'all' }, evidence: 'Firmada' })
  copia = (await medica.post(`/patients/${paciente.id}/photos/${foto.id}/copies`, { use: 'teaching' })).body
})

const period = `from=${at('00:00')}&to=${at('23:59')}`

/** Todas las operaciones de una organización, con datos que funcionan para quien tiene permiso. */
const operations = (org: TestOrganization): [string, string, unknown?][] => [
  ['GET', org.path('/professionals')],
  ['GET', org.path('/services')],
  ['GET', org.path('/calendar-sources')],
  ['GET', org.path(`/calendar-events?${period}`)],
  ['GET', org.path(`/availability?from=2030-01-08&days=1&durationMin=30&professionalId=${titular.professionalId}`)],
  ['GET', org.path(`/appointments?${period}`)],
  ['POST', org.path('/appointments'), reservation(titular.professionalId!, { start: at('15:00'), end: at('15:30') })],
  ['PATCH', org.path(`/appointments/${turno.id}`), { version: 1, administrativeNote: 'x' }],
  ['GET', org.path(`/reconciliation?${period}`)],
  ['POST', org.path(`/appointments/${turno.id}/complete`), { version: 1, patientId: paciente.id }],
  ['POST', org.path(`/appointments/${turno.id}/unlink`), { version: 1 }],
  ['POST', org.path(`/appointments/${turno.id}/google-review`), { version: 1, keep: 'app' }],
  ['GET', org.path(`/appointments/${turno.id}/google-event`)],
  ['PUT', org.path('/calendar-events/x/classification'), { as: 'block' }],
  ['DELETE', org.path('/calendar-events/x/classification')],
  ['PATCH', org.path(`/services/${servicio}`), { aliases: ['ctrl'] }],
  ['GET', org.path('/patients?q=maria')],
  ['GET', org.path('/patients-similar?q=maria')],
  ['GET', org.path(`/patients/${paciente.id}`)],
  ['POST', org.path('/patients'), { firstName: 'Intrusa' }],
  ['PATCH', org.path(`/patients/${paciente.id}`), { version: 1, firstName: 'Cambiada' }],
  ['GET', org.path(`/patient-avatars?ids=${X}`)],
  ['PUT', org.path(`/patients/${paciente.id}/avatar`), { image: 'AAAA' }],
  ['DELETE', org.path(`/patients/${paciente.id}/avatar`)],
  ['GET', org.path('/follow-ups')],
  ['GET', org.path('/follow-up-assignees')],
  ['PATCH', org.path(`/follow-ups/${visita.outcome.followUpId}`), { action: 'resolve', version: 1 }],
  ['POST', org.path('/calendar-connection/sync')],
]
const X = '00000000-0000-4000-8000-000000000000'
/** Todo lo que toca historia, fotos o autorizaciones de una paciente. */
const clinicalOperations = (org: TestOrganization): [string, string, unknown?][] => {
  const p = `/patients/${paciente.id}`
  const draft = { reason: '', objective: '', evaluation: '', indications: '', procedures: [] }
  return [
    ['GET', org.path(`${p}/clinical-record`)],
    ['POST', org.path(`${p}/plan-revisions`), { baseRevision: 0, change: { type: 'add', status: 'agreed', title: 'Intruso' } }],
    ['POST', org.path(`${p}/initial-summary`), { text: 'Intruso', asOf: '2026-01-01', source: 'x' }],
    ['POST', org.path(`${p}/alerts`), { text: 'Intrusa' }],
    ['DELETE', org.path(`${p}/alerts/${X}`)],
    ['POST', org.path(`${p}/encounters`), {}],
    ['PUT', org.path(`${p}/encounters/${visita.id}`), { version: 1, content: draft }],
    ['DELETE', org.path(`${p}/encounters/${visita.id}`)],
    ['POST', org.path(`${p}/encounters/${visita.id}/close`), { version: 1, outcome: { type: 'on_demand' } }],
    ['POST', org.path(`${p}/encounters/${visita.id}/amendments`), { baseNumber: 0, content: draft, reason: 'x' }],
    ['GET', org.path(`${p}/photos`)],
    ['GET', org.path(`${p}/photos/${foto.id}/original`)],
    ['GET', org.path(`${p}/photos/${foto.id}/thumbnail`)],
    ['POST', org.path(`${p}/photos/${foto.id}/void`), { reason: 'x' }],
    ['POST', org.path(`${p}/image-decisions`), { use: 'teaching', decision: 'granted', scope: { kind: 'all' }, evidence: 'x' }],
    ['POST', org.path(`${p}/photos/${foto.id}/copies`), { use: 'teaching' }],
    ['GET', org.path(`${p}/photo-copies/${copia.id}/image`)],
    ['POST', org.path(`${p}/encounters/${visita.id}/capture-links`)],
  ]
}
/** Exigen el rol médico, pero no una relación con esa paciente, o la comprueban de otra forma. */
const doctorOperations = (org: TestOrganization): [string, string, unknown?][] => [
  ['POST', org.path(`/patients/${paciente.id}/access-grants`), { reason: 'x' }],
  ['GET', org.path('/open-encounters')],
  ['GET', org.path('/procedure-templates')],
  ['POST', org.path('/procedure-templates'), { name: 'Intrusa', zones: [], products: [] }],
  ['PUT', org.path(`/procedure-templates/${X}`), { version: 1, name: 'x', zones: [], products: [] }],
  ['DELETE', org.path(`/procedure-templates/${X}`)],
  ['GET', org.path(`/capture-links/${vinculo.id}`)],
  ['POST', org.path(`/capture-links/${vinculo.id}/confirm`)],
  ['POST', org.path(`/capture-links/${vinculo.id}/uploads`)],
  ['POST', org.path(`/capture-links/${vinculo.id}/photos`), {
    patientId: paciente.id, encounterId: visita.id, zone: 'lips', view: 'front', uploadId: X,
  }],
]
const ownerOperations = (org: TestOrganization): [string, string, unknown?][] => [
  ['GET', org.path('/team')],
  ['POST', org.path('/team/invitations'), { email: 'intrusa@example.com', roles: ['OWNER'] }],
  ['DELETE', org.path(`/team/invitations/${X}`)],
  ['PATCH', org.path(`/team/members/${colega.membershipId}`), { status: 'suspended' }],
  ['GET', org.path('/calendar-connection')],
  ['POST', org.path('/calendar-connection/start'), { returnTo: 'https://app.prueba.test/conexion/google-calendar', profile: 'reduced' }],
  ['POST', org.path('/calendar-connection'), { code: 'x', state: 'x' }],
  ['PATCH', org.path('/calendar-connection'), { profile: 'private' }],
  ['DELETE', org.path('/calendar-connection')],
]
const allOperations = (org: TestOrganization) =>
  [...operations(org), ...clinicalOperations(org), ...doctorOperations(org), ...ownerOperations(org)]
const attempt = (token: string | undefined, [method, path, body]: [string, string, unknown?]) =>
  call(method, path, { token, body, key: method === 'POST' ? newKey() : undefined })

describe('acceso denegado', () => {
  it('la lista de operaciones probadas está completa', () => {
    const prefix = '/api/v1/organizations/:orgId'
    const registered = new Set(app.routes.filter((r) => r.path.startsWith(prefix) && r.method !== 'ALL').map((r) => `${r.method} ${r.path.slice(prefix.length)}`))
    expect(registered.size).toBe(allOperations(corvera).length)
  })

  it('sin ingreso, o con uno inventado, ninguna operación responde', async () => {
    for (const operation of allOperations(corvera)) {
      for (const token of [undefined, 'inventado']) {
        expect([operation[1], (await attempt(token, operation)).status]).toEqual([operation[1], 401])
      }
    }
  })

  it('otra institución, la plataforma y una institución inexistente reciben la misma respuesta', async () => {
    const missing = { ...corvera, path: (rest: string) => `/organizations/${randomUUID()}${rest}` }
    const malformed = { ...corvera, path: (rest: string) => `/organizations/corvera${rest}` }
    const denied = { code: 'permission_denied', message: 'No tenés permiso para ver o hacer esto' }
    for (const [who, org] of [[ajena, corvera], [plataforma, corvera], [titular, aurora], [titular, missing], [titular, malformed]] as const) {
      for (const operation of allOperations(org)) {
        const reply = await attempt(who.token, operation)
        expect([operation[0], operation[1], reply.status, reply.body]).toEqual([operation[0], operation[1], 403, denied])
      }
    }
    // Ninguno de esos intentos dejó algo guardado.
    const { rows } = await admin.query("SELECT 1 FROM patients WHERE first_name IN ('Intrusa', 'Cambiada')")
    expect(rows).toHaveLength(0)
  })

  it('recepción, la titular sin rol médico y la plataforma no llegan a la historia, los originales ni las miniaturas', async () => {
    const before = await clinicalRows()
    for (const who of [recepcion, administradora, plataforma]) {
      for (const operation of [...clinicalOperations(corvera), ...doctorOperations(corvera)]) {
        const reply = await attempt(who.token, operation)
        expect([operation[0], operation[1], reply.status, reply.body]).toEqual([
          operation[0], operation[1], 403, { code: 'permission_denied', message: 'No tenés permiso para ver o hacer esto' },
        ])
      }
    }
    expect(await clinicalRows()).toEqual(before)
  })

  it('otra médica del mismo consultorio, sin relación con la paciente, tampoco', async () => {
    const before = await clinicalRows()
    for (const operation of clinicalOperations(corvera)) {
      const reply = await attempt(colega.token, operation)
      expect([operation[0], operation[1], reply.status, reply.body.details]).toEqual([operation[0], operation[1], 403, { reason: 'no_care_relationship' }])
    }
    // Una vinculación ajena responde como si no existiera.
    for (const operation of doctorOperations(corvera).filter(([, path]) => path.includes('/capture-links/'))) {
      expect((await attempt(colega.token, operation)).status).toBe(404)
    }
    expect(await clinicalRows()).toEqual(before)
  })

  it('con la misma dirección, quien tiene permiso sí entra', async () => {
    for (const [method, path] of clinicalOperations(corvera).filter(([m]) => m === 'GET')) {
      expect([path, (await attempt(titular.token, [method, path])).status]).toEqual([path, 200])
    }
  })

  it('con el módulo apagado no se entra ni con el rol médico', async () => {
    const set = (on: boolean) =>
      admin.query("UPDATE organization_modules SET org_enabled = $2 WHERE organization_id = $1 AND module_key = 'clinical'", [corvera.id, on])
    await set(false)
    try {
      for (const operation of [...clinicalOperations(corvera), ...doctorOperations(corvera)]) {
        expect([operation[1], (await attempt(titular.token, operation)).status]).toEqual([operation[1], 403])
      }
    } finally {
      await set(true)
    }
  })

  it('la base tampoco entrega historia ni fotos a esas cuentas, aunque la API se equivoque', async () => {
    const client = await admin.connect()
    try {
      for (const [who, org, seen] of [[titular, corvera, 1], [recepcion, corvera, 0], [administradora, corvera, 0], [colega, corvera, 0], [plataforma, corvera, 0], [ajena, aurora, 0]] as const) {
        await client.query('BEGIN; SET LOCAL ROLE app_api')
        await client.query("SELECT set_config('app.user_id', $1, true), set_config('app.organization_id', $2, true)", [who.userId, org.id])
        for (const table of ['encounters', 'encounter_versions', 'photos', 'photo_copies', 'image_use_decisions', 'follow_up_reasons']) {
          const { rows } = await client.query(`SELECT count(*)::int AS n FROM clinical.${table} WHERE patient_id = $1`, [paciente.id])
          expect([who.email, table, rows[0].n > 0]).toEqual([who.email, table, seen === 1])
        }
        await client.query('ROLLBACK')
      }
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('integrar el equipo sin ningún rol no da acceso', async () => {
    const sinRol = await corvera.member('sin_rol', [])
    for (const operation of allOperations(corvera)) expect((await attempt(sinRol.token, operation)).status).toBe(403)
  })

  it('suspender la membresía, la cuenta o la institución corta en el pedido siguiente', async () => {
    const org = await createOrganization('Temporal')
    const persona = await org.member('persona', ['OWNER'])
    const status = async () => (await call('GET', org.path('/patients'), { token: persona.token })).status
    expect(await status()).toBe(200)
    await admin.query("UPDATE memberships SET status = 'suspended' WHERE id = $1", [persona.membershipId])
    expect(await status()).toBe(403)
    await admin.query("UPDATE memberships SET status = 'active' WHERE id = $1", [persona.membershipId])
    await admin.query("UPDATE organizations SET status = 'suspended' WHERE id = $1", [org.id])
    expect(await status()).toBe(403)
    await admin.query("UPDATE organizations SET status = 'active' WHERE id = $1", [org.id])
    await admin.query("UPDATE users SET status = 'suspended' WHERE id = $1", [persona.userId])
    expect(await status()).toBe(401)
  })
})

it('recepción ve la foto de perfil, pero no la pone, cambia ni quita, ni por la base', async () => {
  const path = corvera.path(`/patients/${paciente.id}/avatar`)
  const image = (await jpeg(320)).toString('base64')
  // También la titular sin rol médico.
  const saved = await call('PUT', path, { token: administradora.token, body: { image } })
  const { avatarId } = saved.body
  expect(saved.status).toBe(200)
  for (const operation of [['PUT', path, { image }], ['DELETE', path]] as [string, string, unknown?][]) {
    expect((await attempt(recepcion.token, operation)).status).toBe(403)
  }
  const seen = await call('GET', corvera.path(`/patient-avatars?ids=${avatarId}`), { token: recepcion.token })
  expect(seen.body).toHaveLength(1)

  const client = await admin.connect()
  try {
    await client.query('BEGIN; SET LOCAL ROLE app_api')
    await client.query("SELECT set_config('app.user_id', $1, true), set_config('app.organization_id', $2, true)", [recepcion.userId, corvera.id])
    expect((await client.query('SELECT 1 FROM patient_avatars')).rowCount).toBe(1)
    expect((await client.query("UPDATE patient_avatars SET image = 'x'")).rowCount).toBe(0)
    expect((await client.query('DELETE FROM patient_avatars')).rowCount).toBe(0)
    await expect(client.query("INSERT INTO patient_avatars (organization_id, patient_id, image) VALUES ($1, $2, 'x')", [corvera.id, paciente.id])).rejects.toMatchObject({ code: '42501' })
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})

describe('datos de otra institución', () => {
  it('una ficha o un turno ajenos responden como si no existieran', async () => {
    const token = titular.token
    for (const id of [pacienteAjena.id, randomUUID(), 'otra-cosa']) {
      expect((await call('GET', corvera.path(`/patients/${id}`), { token })).status).toBe(404)
      expect((await call('PATCH', corvera.path(`/patients/${id}`), { token, body: { version: 1, firstName: 'X' } })).status).toBe(404)
    }
    for (const id of [turnoAjeno.id, randomUUID(), 'otra-cosa']) {
      expect((await call('PATCH', corvera.path(`/appointments/${id}`), { token, body: { version: 1, attention: 'cancelled' } })).status).toBe(404)
      expect((await call('POST', corvera.path(`/appointments/${id}/complete`), { token, body: { version: 1, patientId: paciente.id } })).status).toBe(404)
      expect((await call('POST', corvera.path(`/appointments/${id}/unlink`), { token, body: { version: 1 } })).status).toBe(404)
      expect((await call('GET', corvera.path(`/appointments/${id}/google-event`), { token })).status).toBe(404)
    }
    expect((await call('PATCH', corvera.path(`/services/${servicioAjeno}`), { token, body: { aliases: ['xx'] } })).status).toBe(404)
  })

  it('no se puede reservar con paciente, servicio ni profesional ajenos', async () => {
    const book = (extra: object) =>
      call('POST', corvera.path('/appointments'), {
        token: titular.token, key: newKey(), body: reservation(titular.professionalId!, { start: at('11:00'), end: at('11:30'), ...extra }),
      })
    expect((await book({ patientId: pacienteAjena.id })).status).toBe(404)
    expect((await book({ serviceId: servicioAjeno })).status).toBe(422)
    expect((await book({ professionalId: ajena.professionalId })).status).toBe(422)
    const moved = await call('PATCH', corvera.path(`/appointments/${turno.id}`), {
      token: titular.token, body: { version: 1, patientId: pacienteAjena.id },
    })
    expect(moved.status).toBe(404)
  })

  it('buscar, filtrar o crear no revela lo de otra institución, ni con el mismo teléfono', async () => {
    const token = titular.token
    expect((await call('GET', corvera.path('/patients?q=secreta'), { token })).body.total).toBe(0)
    expect((await call('GET', corvera.path('/patients?q=50123456'), { token })).body.total).toBe(1)
    expect((await call('GET', corvera.path(`/appointments?${period}&patientId=${pacienteAjena.id}`), { token })).body).toEqual([])
    const duplicate = await call('POST', corvera.path('/patients'), { token, key: newKey(), body: { firstName: 'Otra', phone: '50123456' } })
    expect(duplicate.body.details.candidates.map((c: { patient: { id: string } }) => c.patient.id)).toEqual([paciente.id])
  })
})

describe('roles', () => {
  it('titular, médica y recepción pueden con la agenda y las pacientes', async () => {
    for (const { token } of [titular, recepcion, administradora]) {
      expect((await call('GET', corvera.path(`/appointments?${period}`), { token })).status).toBe(200)
      expect((await call('GET', corvera.path('/patients'), { token })).status).toBe(200)
    }
  })

  it('la lista de instituciones es solo de la plataforma', async () => {
    for (const { token } of [titular, recepcion, administradora, ajena]) {
      expect((await call('GET', '/platform/organizations', { token })).status).toBe(403)
    }
    const list = await call('GET', '/platform/organizations', { token: plataforma.token })
    expect(list.body.map((o: { id: string }) => o.id)).toEqual(expect.arrayContaining([corvera.id, aurora.id]))
  })

  it('la sesión trae solo las instituciones propias', async () => {
    const session = async (token: string) => (await call('GET', '/session', { token })).body
    expect(await session(titular.token)).toMatchObject({
      user: { id: titular.userId },
      memberships: [{ organization: { id: corvera.id }, roles: ['OWNER', 'DOCTOR'], professionalId: titular.professionalId }],
    })
    expect(await session(plataforma.token)).toMatchObject({ user: { platformRole: 'SUPER_ADMIN' }, memberships: [] })
  })

  it('el usuario de conexión no lee nada por sí solo', async () => {
    const client = await admin.connect()
    try {
      await client.query('SET ROLE app_gateway')
      await expect(client.query('SELECT 1 FROM app.patients')).rejects.toThrow(/permission denied/)
    } finally {
      await client.query('RESET ROLE')
      client.release()
    }
  })
})
