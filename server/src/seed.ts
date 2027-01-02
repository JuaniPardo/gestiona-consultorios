import { createHash } from 'node:crypto'
import pg from 'pg'
import sharp from 'sharp'
import { localDateOf, nowInstant, today } from '@/core/time'
import { normalizeText } from '@/core/text'
// Únicos datos que se comparten con la demo: los mismos ejemplos ficticios.
import { buildSeed, DEMO_USERS, type SeedData } from '@/mocks/seed/build'
import { addClinicalData, type ClinicalSeed } from '@/mocks/seed/clinical'
import { CORVERA } from '@/mocks/seed/corvera'
import { buildPhotoSeed } from '@/mocks/seed/photos'
import type { Storage } from './storage'

/** Cuentas ficticias. El dominio `.test` está reservado: ningún correo puede llegarle a alguien. */
export const SEED_ACCOUNTS: Record<string, string> = {
  [DEMO_USERS.patricia]: 'patricia@corvera.test',
  [DEMO_USERS.owner]: 'marta@corvera.test',
  [DEMO_USERS.receptionist]: 'sofia@corvera.test',
  [DEMO_USERS.platform]: 'juan@plataforma.test',
}

/** Identificador estable a partir del nombre corto de la demo. */
const uid = (key: string): string => {
  const hex = createHash('sha256').update(`corvera-ejemplo:${key}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

type Insert = (table: string, rows: Record<string, unknown>[]) => Promise<void>

const insertInto = (client: pg.Client): Insert => async (name, rows) => {
  const table = name.includes('.') ? name : `app.${name}`
  if (!rows.length) return
  const columns = Object.keys(rows[0]!).map((c) => client.escapeIdentifier(c)).join(', ')
  await client.query(
    `INSERT INTO ${table} (${columns}) SELECT ${columns} FROM json_populate_recordset(NULL::${table}, $1)`,
    [JSON.stringify(rows)],
  )
}

const insertModules = (insert: Insert, org: string) =>
  insert('organization_modules', ['clinical', 'follow_ups'].map((module_key) => ({
    organization_id: org, module_key, platform_allowed: true, org_enabled: true,
  })))

// Columnas a mano: `completeness` y otras las calcula la base.
async function insertAppointments(client: pg.Client, org: string, appointments: SeedData['appointments']) {
  for (const a of appointments) {
    const complete = Boolean(a.patientId && a.serviceId)
    await client.query(
      `INSERT INTO app.appointments (id, organization_id, professional_id, starts_at, ends_at, original_text, patient_id,
         service_id, completed_at, confirmation, attention, deposit, deposit_recorded_at, deposit_amount_cents, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)`,
      [
        uid(a.id), org, uid(a.professionalId), a.start, a.end, a.originalText, a.patientId ? uid(a.patientId) : null,
        a.serviceId ? uid(a.serviceId) : null, complete ? a.createdAt : null, a.confirmation, a.attention, a.deposit,
        a.depositRecordedAt ?? null, a.depositAmountCents ?? null, a.createdAt,
      ],
    )
  }
}

async function insertClinical(insert: Insert, org: string, data: SeedData & ClinicalSeed) {
  const owner = (row: { patientId: string }) => ({ organization_id: org, patient_id: uid(row.patientId) })
  const service = (id: string | undefined) => id && uid(id)
  const userOf = (professionalId: string) => uid(data.professionals.find((p) => p.id === professionalId)!.userId!)
  await insert('clinical.encounters', data.encounters.map((e) => ({
    id: uid(e.id), ...owner(e), professional_id: uid(e.professionalId), appointment_id: e.appointmentId ? uid(e.appointmentId) : null,
    occurred_at: e.occurredAt, closed_at: e.closedAt, outcome: e.outcome?.type ?? 'on_demand', draft_version: 1,
  })))
  await insert('clinical.encounter_versions', data.encounters.map(({ reason, objective, evaluation, procedures, indications, ...e }) => ({
    id: uid(`version:${e.id}`), ...owner(e), encounter_id: uid(e.id), version: 1, author_id: userOf(e.professionalId),
    content: { reason, objective, evaluation, indications, procedures: procedures.map((p) => ({ ...p, serviceId: service(p.serviceId) })) },
    saved_at: e.closedAt, locked_at: e.closedAt,
  })))
  await insert('clinical.initial_summaries', data.initialSummaries.map((s) => ({
    id: uid(s.id), ...owner(s), content: s.text, as_of: s.asOf, source: s.source, author_id: uid(s.authorId), recorded_at: s.recordedAt,
  })))
  await insert('clinical.clinical_alerts', data.clinicalAlerts.map((a) => ({
    id: uid(a.id), ...owner(a), detail: a.text, recorded_by: uid(DEMO_USERS.patricia), recorded_at: a.recordedAt,
  })))
  await insert('clinical.plan_revisions', data.planRevisions.map((r) => ({
    id: uid(r.id), ...owner(r), revision: r.revision, author_id: uid(r.authorId), created_at: r.createdAt,
    encounter_id: r.encounterId && uid(r.encounterId), steps: r.steps.map((s) => ({ ...s, encounterId: s.encounterId && uid(s.encounterId) })),
  })))
  await insert('clinical.procedure_templates', data.procedureTemplates.map(({ id, serviceId, name, zones, products, indications }) => ({
    id: uid(id), organization_id: org, service_id: service(serviceId), name, content: { zones, products, indications },
    version: 1, updated_at: nowInstant(),
  })))
  await insert('app.follow_ups', data.followUps.map((f) => ({
    id: uid(f.id), ...owner(f), encounter_id: uid(f.encounterId), responsible_membership_id: uid(`miembro:${f.responsibleUserId}`),
    kind: f.kind, review_on: f.reviewOn, status: f.status, appointment_id: f.appointmentId && uid(f.appointmentId), version: 1,
    created_at: f.createdAt, updated_at: f.updatedAt,
  })))
  await insert('clinical.follow_up_reasons', data.followUps.map((f) => ({ ...owner(f), follow_up_id: uid(f.id), reason: f.reason })))
}

async function insertPhotos(insert: Insert, org: string, data: SeedData & ClinicalSeed, storage: Storage | undefined) {
  const { imageDecisions, ...images } = buildPhotoSeed(data)
  const owner = (row: { patientId: string }) => ({ organization_id: org, patient_id: uid(row.patientId) })
  await insert('clinical.image_use_decisions', imageDecisions.map((d) => ({
    id: uid(d.id), ...owner(d), use: d.use, decision: d.decision, scope: 'all', includes_future: true, evidence: d.evidence,
    recorded_by: uid(d.recordedBy), recorded_at: d.recordedAt,
  })))
  if (storage) await insertImages(insert, org, images, storage)
}

/** Los mismos dibujos de la demo, como imagen. Ninguna es la foto de una persona. */
async function insertImages(
  insert: Insert, org: string, { photos, photoFiles }: Pick<ReturnType<typeof buildPhotoSeed>, 'photos' | 'photoFiles'>, storage: Storage,
) {
  const rows = await Promise.all(photos.map(async (photo) => {
    const drawing = photoFiles.find((f) => f.photoId === photo.id)!
    const [original, thumbnail] = await Promise.all([drawing.original, drawing.thumbnail].map((svg) => sharp(Buffer.from(svg)).jpeg().toBuffer()))
    const folder = `${org}/${uid(photo.patientId)}/${uid(photo.id)}`
    await storage.put(`${folder}/original`, original!, 'image/jpeg')
    await storage.put(`${folder}/miniatura`, thumbnail!, 'image/jpeg')
    return {
      id: uid(photo.id), organization_id: org, patient_id: uid(photo.patientId), encounter_id: uid(photo.encounterId), zone: photo.zone, view: photo.view, taken_at: photo.takenAt,
      content_type: 'image/jpeg', byte_size: original!.length, sha256: `\\x${createHash('sha256').update(original!).digest('hex')}`,
      uploaded_by: uid(photo.takenBy),
    }
  }))
  await insert('clinical.photos', rows)
}

/**
 * Carga la institución de ejemplo en una base vacía. `subjectOf` da el identificador de
 * cada cuenta en el proveedor de acceso. Sin `storage` no carga fotos.
 */
export async function seed(connectionString: string, subjectOf: (email: string) => string, storage?: Storage): Promise<void> {
  const day = today(CORVERA.timezone)
  const data = addClinicalData(buildSeed(day, nowInstant()), day, nowInstant())
  const client = new pg.Client({ connectionString })
  await client.connect()
  const insert = insertInto(client)
  try {
    await client.query('BEGIN; SET LOCAL ROLE app_owner; SET LOCAL search_path = app, extensions')
    const { rows } = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM app.organizations')
    if (rows[0]!.n > 0) throw new Error('La base ya tiene instituciones: los ejemplos solo se cargan en una base vacía.')

    const org = uid(CORVERA.id)
    const { displayName, tagline, ...theme } = CORVERA.branding
    await insert('users', data.users.map((u) => ({
      id: uid(u.id), auth_subject: subjectOf(SEED_ACCOUNTS[u.id]!), email: SEED_ACCOUNTS[u.id], full_name: u.name,
      status: 'active', created_at: nowInstant(),
    })))
    await insert('platform_role_assignments', data.users.filter((u) => u.platformRole).map((u) => ({
      user_id: uid(u.id), role: u.platformRole, granted_at: nowInstant(),
    })))
    await insert('organizations', [{
      id: org, slug: CORVERA.slug, name: CORVERA.name, time_zone: CORVERA.timezone, currency: CORVERA.currency,
      locale: CORVERA.locale, status: 'active', created_at: nowInstant(),
    }])
    await insertModules(insert, org)
    await insert('organization_branding', [{ organization_id: org, display_name: displayName, tagline, theme, assets: {} }])
    await insert('memberships', data.memberships.map((m) => ({
      id: uid(`miembro:${m.userId}`), organization_id: org, user_id: uid(m.userId), status: 'active', created_at: nowInstant(),
    })))
    await insert('membership_roles', data.memberships.flatMap((m) => m.roles.map((role) => ({
      organization_id: org, membership_id: uid(`miembro:${m.userId}`), role, granted_at: nowInstant(),
    }))))
    await insert('professionals', data.professionals.map((p) => ({
      id: uid(p.id), organization_id: org, membership_id: p.userId && uid(`miembro:${p.userId}`), display_name: p.name, active: true,
    })))
    await insert('working_hours', data.professionals.flatMap((p) => p.workingHours.map((h, i) => ({
      id: uid(`${p.id}:${i}`), organization_id: org, professional_id: uid(p.id), weekday: h.weekday || 7, starts_at: h.from, ends_at: h.to,
    }))))
    await insert('services', data.services.map((s) => ({
      id: uid(s.id), organization_id: org, name: s.name, default_duration_min: s.durationMin, active: true,
    })))
    await insert('service_aliases', data.services.flatMap((s) => s.aliases.map((alias) => ({
      organization_id: org, service_id: uid(s.id), alias: normalizeText(alias),
    }))))
    // Columnas a mano: `search_name`, `completeness` y otras las calcula la base.
    for (const p of data.patients) {
      await client.query(
        'INSERT INTO app.patients (id, organization_id, first_name, last_name, phone) VALUES ($1, $2, $3, $4, $5)',
        [uid(p.id), org, p.firstName, p.lastName ?? null, p.phone ?? null],
      )
    }
    await insertAppointments(client, org, data.appointments)
    await insertClinical(insert, org, data)
    await insertPhotos(insert, org, data, storage)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    await client.end()
  }
}

/**
 * Suma historia, pendientes y fotos a una base de ejemplo cargada antes de que existieran. Solo
 * agrega: no cambia ni borra turnos, pacientes o cuentas. `false` si no es la de ejemplo o ya los tiene.
 */
export async function addHistory(connectionString: string, storage?: Storage): Promise<boolean> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  const org = uid(CORVERA.id)
  try {
    await client.query('BEGIN; SET LOCAL ROLE app_owner; SET LOCAL search_path = app, extensions')
    const { rows } = await client.query<{ created_at: Date }>(
      `SELECT created_at FROM organizations o WHERE id = $1
         AND NOT EXISTS (SELECT 1 FROM organization_modules WHERE organization_id = o.id AND module_key IN ('clinical', 'follow_ups'))
         AND NOT EXISTS (SELECT 1 FROM clinical.encounters WHERE organization_id = o.id) FOR UPDATE`,
      [org],
    )
    if (!rows[0]) return false
    // Con la fecha de la primera carga salen los mismos turnos, así cada visita encuentra el suyo.
    const then = rows[0].created_at.toISOString()
    const day = localDateOf(then, CORVERA.timezone)
    const data = addClinicalData(buildSeed(day, then), day, then)
    const saved = await client.query<{ id: string; patient_id: string | null }>('SELECT id, patient_id FROM appointments WHERE organization_id = $1', [org])
    const patientOf = new Map(saved.rows.map((a) => [a.id, a.patient_id]))
    // Un turno que ya no está, o que se cambió de paciente, deja la visita sin turno.
    const encounters = data.encounters.map((e) => ({
      ...e, appointmentId: e.appointmentId && patientOf.get(uid(e.appointmentId)) === uid(e.patientId) ? e.appointmentId : undefined,
    }))
    const linked = new Set(data.followUps.map((f) => f.appointmentId))
    const insert = insertInto(client)
    await insertAppointments(client, org, data.appointments.filter((a) => linked.has(a.id) && !patientOf.has(uid(a.id))))
    await insertModules(insert, org)
    await insertClinical(insert, org, { ...data, encounters })
    await insertPhotos(insert, org, data, storage)
    await client.query('COMMIT')
    return true
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
}

/**
 * Suma las fotos de ejemplo a una base que se cargó sin almacenamiento. Devuelve cuántas agregó: saltea
 * las que ya están, también las anuladas, y las de una visita que no existe. No toca nada más.
 */
export async function addPhotos(connectionString: string, storage: Storage): Promise<number> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  const org = uid(CORVERA.id)
  try {
    await client.query('BEGIN; SET LOCAL ROLE app_owner; SET LOCAL search_path = app, extensions')
    const { rows } = await client.query<{ created_at: Date }>('SELECT created_at FROM organizations WHERE id = $1 FOR UPDATE', [org])
    if (!rows[0]) throw new Error('Esta base no es la de ejemplo: no se cargó ninguna foto.')
    // Con la fecha de la primera carga, cada foto queda con la de su visita.
    const then = rows[0].created_at.toISOString()
    const day = localDateOf(then, CORVERA.timezone)
    const { photos, photoFiles } = buildPhotoSeed(addClinicalData(buildSeed(day, then), day, then))
    const idsOf = async (table: string) =>
      new Set((await client.query<{ id: string }>(`SELECT id FROM ${table} WHERE organization_id = $1`, [org])).rows.map((r) => r.id))
    const visits = await idsOf('clinical.encounters')
    const saved = await idsOf('clinical.photos')
    const missing = photos.filter((p) => visits.has(uid(p.encounterId)) && !saved.has(uid(p.id)))
    await insertImages(insertInto(client), org, { photos: missing, photoFiles }, storage)
    await client.query('COMMIT')
    return missing.length
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
}

/** Si la base ya tiene alguna institución, de ejemplo o no. */
export async function hasOrganizations(connectionString: string): Promise<boolean> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    await client.query('BEGIN; SET LOCAL ROLE app_owner')
    const { rows } = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM app.organizations')
    await client.query('ROLLBACK')
    return rows[0]!.n > 0
  } finally {
    await client.end()
  }
}

/**
 * Crea las cuentas ficticias en Supabase Auth y devuelve sus identificadores por correo. Si
 * un intento anterior ya las creó, las reutiliza y les pone la contraseña indicada.
 */
export async function createSupabaseAccounts(url: string, secretKey: string, password: string): Promise<Map<string, string>> {
  const admin = async (method: string, path: string, body?: unknown): Promise<Response> =>
    fetch(`${url.replace(/\/$/, '')}/admin/users${path}`, {
      method,
      headers: {
        apikey: secretKey,
        'Content-Type': 'application/json',
        // Las claves sb_secret_… no son un JWT y van solo en `apikey`. Las anteriores van en los dos.
        ...(!secretKey.startsWith('sb_') && { Authorization: `Bearer ${secretKey}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
  const check = (response: Response, email: string) => {
    if (!response.ok) throw new Error(`No se pudo crear ${email} en el proveedor de acceso (${response.status})`)
  }

  const ids = new Map<string, string>()
  for (const email of Object.values(SEED_ACCOUNTS)) {
    const created = await admin('POST', '', { email, password, email_confirm: true })
    if (created.status === 422) {
      const list = await admin('GET', '?page=1&per_page=200')
      check(list, email)
      const { users } = (await list.json()) as { users: { id: string; email?: string }[] }
      const existing = users.find((u) => u.email === email)
      if (!existing) check(created, email)
      check(await admin('PUT', `/${existing!.id}`, { password, email_confirm: true }), email)
      ids.set(email, existing!.id)
      continue
    }
    check(created, email)
    ids.set(email, ((await created.json()) as { id: string }).id)
  }
  return ids
}
