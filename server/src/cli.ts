import { createStorage } from './storage'
import { localSubject } from './auth/local'
import { migrate, setGatewayPassword } from './migrate'
import { addHistory, addPhotos, createSupabaseAccounts, hasOrganizations, seed } from './seed'

const need = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`Falta ${name}`)
  return value
}

/** Tareas de base de datos. Usan la conexión de quien migra, no la de la API. */
async function main(command: string | undefined) {
  const admin = need('ADMIN_DATABASE_URL')
  // Sin estas variables, los ejemplos se cargan sin fotos.
  const { STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY } = process.env
  const storage = createStorage({ STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY })
  if (command === 'migrate') {
    const applied = await migrate(admin)
    console.log(applied.length ? `Aplicadas: ${applied.join(', ')}` : 'La base ya estaba al día')
    if (process.env.API_DB_PASSWORD) {
      await setGatewayPassword(admin, process.env.API_DB_PASSWORD)
      console.log('Usuario app_gateway habilitado')
    }
  } else if (command === 'seed') {
    if (await hasOrganizations(admin)) {
      const added = await addHistory(admin, storage)
      console.log(added
        ? 'Se sumaron historia y pendientes a los datos de ejemplo, sin tocar lo que ya había'
        : 'La base ya tiene instituciones: no se cargó ni se cambió nada')
      return
    }
    if (process.env.AUTH_PROVIDER === 'supabase') {
      const ids = await createSupabaseAccounts(need('AUTH_URL'), need('AUTH_SECRET_KEY'), need('SEED_PASSWORD'))
      await seed(admin, (email) => ids.get(email)!, storage)
    } else {
      await seed(admin, localSubject, storage)
    }
    console.log(`Datos ficticios cargados${storage ? '' : ', sin fotos: faltan las variables STORAGE_*'}`)
  } else if (command === 'seed-photos') {
    if (!storage) throw new Error('Faltan las variables STORAGE_*')
    const added = await addPhotos(admin, storage)
    console.log(added ? `Se sumaron ${added} fotos de ejemplo` : 'Las fotos de ejemplo ya estaban: no se cambió nada')
  } else {
    throw new Error('Uso: cli.js migrate | seed | seed-photos')
  }
}

main(process.argv[2]).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
