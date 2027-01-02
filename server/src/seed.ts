import { createHash } from 'node:crypto'
import pg from 'pg'
import { nowInstant, today } from '@/core/time'
import { normalizeText } from '@/core/text'
// Únicos datos que se comparten con la demo: los mismos ejemplos ficticios.
import { buildSeed, DEMO_USERS } from '@/mocks/seed/build'
import { CORVERA } from '@/mocks/seed/corvera'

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

/**
 * Carga la institución de ejemplo en una base vacía. `subjectOf` da el identificador de
 * cada cuenta en el proveedor de acceso.
 */
export async function seed(connectionString: string, subjectOf: (email: string) => string): Promise<void> {
  const data = buildSeed(today(CORVERA.timezone), nowInstant())
  const client = new pg.Client({ connectionString })
  await client.connect()
  const insert = async (table: string, rows: Record<string, unknown>[]) => {
    if (!rows.length) return
    const columns = Object.keys(rows[0]!).map((c) => client.escapeIdentifier(c)).join(', ')
    await client.query(
      `INSERT INTO app.${table} (${columns}) SELECT ${columns} FROM json_populate_recordset(NULL::app.${table}, $1)`,
      [JSON.stringify(rows)],
    )
  }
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
    for (const a of data.appointments) {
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
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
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
