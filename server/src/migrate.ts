import { createHash } from 'node:crypto'
import pg from 'pg'

const files = import.meta.glob<string>('../migrations/*.sql', { query: '?raw', import: 'default', eager: true })

const migrations = Object.entries(files)
  .map(([path, sql]) => ({ name: path.split('/').at(-1)!, sql, checksum: createHash('sha256').update(sql).digest('hex') }))
  .sort((a, b) => a.name.localeCompare(b.name))

/** Aplica lo que falte, cada archivo entero o nada. Repetirlo no cambia nada. */
export async function migrate(connectionString: string): Promise<string[]> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  const applied: string[] = []
  try {
    // Dos despliegues a la vez no migran juntos.
    await client.query("SELECT pg_advisory_lock(hashtext('gestiona-consultorios:migraciones'))")
    await client.query(`CREATE SCHEMA IF NOT EXISTS app_meta;
      CREATE TABLE IF NOT EXISTS app_meta.migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`)
    const { rows } = await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM app_meta.migrations')
    const done = new Map(rows.map((r) => [r.name, r.checksum]))
    for (const { name, sql, checksum } of migrations) {
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`${name} cambió después de aplicarse. Los cambios van en una migración nueva.`)
        continue
      }
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('RESET ROLE; RESET search_path')
        await client.query('INSERT INTO app_meta.migrations (name, checksum) VALUES ($1, $2)', [name, checksum])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
      applied.push(name)
    }
  } finally {
    await client.end()
  }
  return applied
}

/** Habilita el usuario con el que se conecta la API. */
export async function setGatewayPassword(connectionString: string, password: string): Promise<void> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    await client.query(`ALTER ROLE app_gateway LOGIN PASSWORD ${client.escapeLiteral(password)}`)
  } finally {
    await client.end()
  }
}
