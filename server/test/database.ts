import pg from 'pg'
import type { TestProject } from 'vitest/node'
import { migrate } from '../src/migrate'

declare module 'vitest' {
  interface ProvidedContext {
    adminUrl: string
    apiUrl: string
  }
}

/** Base temporal en un PostgreSQL local de prueba. Requiere un superusuario. */
export default async function setup(project: TestProject) {
  const server = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres'
  const name = `corvera_prueba_${process.pid}`
  const admin = new pg.Client({ connectionString: server })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${name}`)
  const at = (user?: string) => {
    const url = new URL(server)
    url.pathname = `/${name}`
    if (user) {
      url.username = user
      url.password = user
    }
    return url.toString()
  }
  await migrate(at())
  // Con los mismos permisos que app_gateway, sin tocar la contraseña de otra base de este servidor.
  await admin.query(`CREATE ROLE ${name} LOGIN NOINHERIT PASSWORD '${name}' IN ROLE app_api, app_platform, app_worker`)
  project.provide('adminUrl', at())
  project.provide('apiUrl', at(name))
  return async () => {
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`)
    await admin.query(`DROP ROLE ${name}`)
    await admin.end()
  }
}
