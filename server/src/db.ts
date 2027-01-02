import pg from 'pg'

export type Client = pg.PoolClient
export type Pool = pg.Pool

export const createPool = (connectionString: string, max = 10): Pool => {
  const pool = new pg.Pool({ connectionString, max, connectionTimeoutMillis: 10_000 })
  // Una conexión libre que se corta no debe tirar abajo la API.
  pool.on('error', (error) => console.error(JSON.stringify({ level: 'error', event: 'db_idle', message: error.message })))
  return pool
}

/** Chocaron dos pedidos simultáneos: repetir vuelve a comprobar con lo que guardó el otro. */
export const DOUBLE_BOOKING = '23P01'
const RETRYABLE = new Set([DOUBLE_BOOKING, '40P01', '40001'])

export const pgCode = (error: unknown): string | undefined =>
  error instanceof pg.DatabaseError ? error.code : undefined

/**
 * Corre la operación en una transacción con ese usuario de base. `SET LOCAL` termina con
 * ella: una conexión reutilizada nunca arrastra la identidad del pedido anterior.
 */
export async function transaction<T>(
  pool: Pool,
  role: 'app_api' | 'app_platform' | 'app_worker',
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect()
    let broken = false
    try {
      await client.query(`BEGIN; SET LOCAL ROLE ${role}; SET LOCAL search_path = app, extensions; SET LOCAL statement_timeout = '10s'`)
      const result = await operation(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {
        broken = true
      })
      if (attempt < 3 && RETRYABLE.has(pgCode(error) ?? '')) continue
      throw error
    } finally {
      client.release(broken)
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Un identificador con otra forma no existe: se responde igual, sin consultar la base. */
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)
