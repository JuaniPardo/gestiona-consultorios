import { HttpProblem } from '@/core/http/problem'

const WINDOW_MS = 15 * 60_000
const MAX_KEYS = 10_000

/**
 * Frena intentos repetidos de adivinar una contraseña. Vive en memoria: alcanza para
 * una sola máquina y se reinicia con ella. El proveedor suma sus propios límites.
 */
export function attemptLimiter(max: number, now: () => number = Date.now) {
  const failures = new Map<string, { count: number; until: number }>()
  const current = (key: string) => {
    const entry = failures.get(key)
    return entry && entry.until > now() ? entry : undefined
  }
  return {
    assert(key: string) {
      if ((current(key)?.count ?? 0) >= max) {
        throw new HttpProblem('too_many_attempts', 'Hubo demasiados intentos. Esperá 15 minutos y probá de nuevo.')
      }
    },
    fail(key: string) {
      if (failures.size >= MAX_KEYS) for (const [k, v] of failures) if (v.until <= now()) failures.delete(k)
      const entry = current(key)
      if (entry) entry.count += 1
      else failures.set(key, { count: 1, until: now() + WINDOW_MS })
    },
    clear: (key: string) => void failures.delete(key),
  }
}
