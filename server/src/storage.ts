import { AwsClient } from 'aws4fetch'
import { HttpProblem } from '@/core/http/problem'
import type { SignedUrl } from '@/modules/photos/types'
import type { Config } from './config'

/** Lo justo para que la imagen empiece a bajar. Ver otra vez exige pedir otra dirección. */
export const VIEW_SECONDS = 60
export const UPLOAD_SECONDS = 5 * 60
const TIMEOUT_MS = 20_000

/** Archivos privados con la interfaz de S3: R2 en producción, el emulador de Cloudflare en local. */
export interface Storage {
  /** Dirección temporal. Llamar solo después de comprobar permisos: quien la tenga, entra. */
  sign(method: 'GET' | 'PUT', key: string, seconds: number): Promise<SignedUrl>
  /** `null` si no existe. Falla si supera `maxBytes`. */
  get(key: string, maxBytes: number): Promise<Buffer | null>
  put(key: string, body: Uint8Array, contentType: string): Promise<void>
  remove(keys: string[]): Promise<void>
}

export const unavailable = () =>
  new HttpProblem('provider_unavailable', 'Las fotos no están disponibles en este momento. Probá de nuevo en unos minutos.')

export class TooLarge extends Error {}

type Settings = Pick<Config, 'STORAGE_ENDPOINT' | 'STORAGE_BUCKET' | 'STORAGE_ACCESS_KEY_ID' | 'STORAGE_SECRET_ACCESS_KEY'>

export function createStorage(config: Settings): Storage | undefined {
  const { STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY } = config
  if (!STORAGE_ENDPOINT || !STORAGE_BUCKET || !STORAGE_ACCESS_KEY_ID || !STORAGE_SECRET_ACCESS_KEY) return undefined
  const aws = new AwsClient({
    accessKeyId: STORAGE_ACCESS_KEY_ID, secretAccessKey: STORAGE_SECRET_ACCESS_KEY, service: 's3', region: 'auto', retries: 2,
  })
  const urlOf = (key: string) => `${STORAGE_ENDPOINT.replace(/\/$/, '')}/${STORAGE_BUCKET}/${key}`
  const send = async (key: string, init: { method: string; body?: BodyInit; headers?: Record<string, string> }) => {
    const response = await aws.fetch(urlOf(key), { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => undefined)
    if (response?.ok || response?.status === 404) return response
    // Solo el estado: la respuesta del proveedor puede citar la clave del archivo.
    console.error(JSON.stringify({ level: 'error', event: 'storage', method: init.method, status: response?.status ?? 'sin respuesta' }))
    throw unavailable()
  }
  return {
    async sign(method, key, seconds) {
      const url = new URL(urlOf(key))
      url.searchParams.set('X-Amz-Expires', String(seconds))
      const signed = await aws.sign(url.toString(), { method, aws: { signQuery: true } })
      return { url: signed.url, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() }
    },
    async get(key, maxBytes) {
      const response = await send(key, { method: 'GET' })
      if (response.status === 404) return null
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        for await (const chunk of response.body ?? []) {
          size += chunk.length
          if (size > maxBytes) throw new TooLarge()
          chunks.push(chunk)
        }
      } catch (error) {
        throw error instanceof TooLarge ? error : unavailable()
      }
      return Buffer.concat(chunks)
    },
    async put(key, body, contentType) {
      const response = await send(key, { method: 'PUT', body: body as BodyInit, headers: { 'Content-Type': contentType } })
      if (!response.ok) throw unavailable()
    },
    async remove(keys) {
      for (const key of keys) await send(key, { method: 'DELETE' })
    },
  }
}
