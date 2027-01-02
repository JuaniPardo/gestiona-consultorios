import { z } from 'zod'

const schema = z
  .object({
    /** Conexión con `app_gateway`, nunca con el dueño de las tablas. */
    DATABASE_URL: z.string().min(1),
    /** Conexiones por instancia. Con varias instancias, usar el agrupador en modo transacción. */
    DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(5),
    PORT: z.coerce.number().int().default(8787),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** `local`: cuentas ficticias con una contraseña común. `supabase`: proveedor real. */
    AUTH_PROVIDER: z.enum(['local', 'supabase']).default('local'),
    AUTH_LOCAL_PASSWORD: z.string().min(8).optional(),
    /** Por ejemplo, https://<proyecto>.supabase.co/auth/v1 */
    AUTH_URL: z.url().optional(),
    /** Clave publicable del proyecto. No usar la secreta. */
    AUTH_API_KEY: z.string().optional(),
    /** Encabezado con la dirección de quien se conecta, si hay un intermediario de confianza. */
    CLIENT_IP_HEADER: z.string().optional(),
    /** Almacenamiento privado de fotos con la interfaz de S3. En R2, https://<cuenta>.r2.cloudflarestorage.com */
    STORAGE_ENDPOINT: z.url().optional(),
    STORAGE_BUCKET: z.string().optional(),
    /** Clave de R2 limitada a ese bucket, con lectura y escritura de objetos. */
    STORAGE_ACCESS_KEY_ID: z.string().optional(),
    STORAGE_SECRET_ACCESS_KEY: z.string().optional(),
    /** Carpeta con la app compilada, para servir todo desde la misma dirección. */
    STATIC_DIR: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message })
    const storage = [v.STORAGE_ENDPOINT, v.STORAGE_BUCKET, v.STORAGE_ACCESS_KEY_ID, v.STORAGE_SECRET_ACCESS_KEY].filter(Boolean).length
    if (storage > 0 && storage < 4) fail('Para las fotos hacen falta las cuatro variables STORAGE_*')
    if (v.NODE_ENV === 'production' && v.STORAGE_ENDPOINT && !v.STORAGE_ENDPOINT.startsWith('https:')) fail('STORAGE_ENDPOINT tiene que usar https')
    if (v.AUTH_PROVIDER === 'local' && v.NODE_ENV === 'production') fail('El ingreso local no se permite en producción')
    if (v.AUTH_PROVIDER === 'local' && !v.AUTH_LOCAL_PASSWORD) fail('Falta AUTH_LOCAL_PASSWORD')
    if (v.AUTH_PROVIDER === 'supabase' && !(v.AUTH_URL && v.AUTH_API_KEY)) fail('Faltan AUTH_URL y AUTH_API_KEY')
  })

export type Config = z.output<typeof schema>

export function readConfig(env: NodeJS.ProcessEnv): Config {
  // Una variable vacía es lo mismo que no ponerla.
  const result = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v)))
  if (result.success) return result.data
  // Solo nombres y motivos: un valor podría ser secreto.
  throw new Error(`Configuración inválida:\n${result.error.issues.map((i) => `- ${[i.path.join('.'), i.message].filter(Boolean).join(': ')}`).join('\n')}`)
}
