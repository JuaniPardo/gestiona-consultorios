import { useCallback, useState } from 'react'

/**
 * Estado que sobrevive a cambiar de app. iOS puede cerrar la página mientras
 * la persona está en WhatsApp, por eso se escribe en cada cambio y no al salir.
 * Solo para datos administrativos: nunca guardar acá contenido clínico.
 */
const PREFIX = 'gc:draft:'
/** Avisa a quien tenga un borrador en pantalla que ya no existe. */
export const DRAFTS_CLEARED = 'gc:drafts-cleared'
const MAX_AGE_MS = 12 * 60 * 60 * 1000

interface Stored<T> {
  savedAt: number
  value: T
}

/** `maxAgeMs` permite exigir algo más reciente sin borrar lo guardado. */
export function readDraft<T>(key: string, maxAgeMs = MAX_AGE_MS): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (!raw) return null
    const stored = JSON.parse(raw) as Stored<T>
    if (Date.now() - stored.savedAt > MAX_AGE_MS) {
      localStorage.removeItem(PREFIX + key)
      return null
    }
    return Date.now() - stored.savedAt > maxAgeMs ? null : stored.value
  } catch {
    return null
  }
}

export function writeDraft<T>(key: string, value: T | null): void {
  try {
    if (value === null) localStorage.removeItem(PREFIX + key)
    else localStorage.setItem(PREFIX + key, JSON.stringify({ savedAt: Date.now(), value } satisfies Stored<T>))
  } catch {
    // Sin almacenamiento (modo privado lleno): la app sigue, sin recuperación.
  }
}

export function clearDrafts(): void {
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key)
  window.dispatchEvent(new Event(DRAFTS_CLEARED))
}

/** Incluir siempre usuario y organización en `key`: ver `useDraftKey`. */
export function useDraft<T>(key: string, initial: T): [T, (next: T) => void, () => void] {
  const [value, setValue] = useState<T>(() => readDraft<T>(key) ?? initial)
  const update = useCallback(
    (next: T) => {
      setValue(next)
      writeDraft(key, next)
    },
    [key],
  )
  const clear = useCallback(() => writeDraft(key, null), [key])
  return [value, update, clear]
}
