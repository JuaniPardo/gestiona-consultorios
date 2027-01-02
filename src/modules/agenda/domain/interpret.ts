import { normalizeText } from '@/core/text'
import type { Service } from '@/modules/catalog/types'

export interface Interpretation {
  /** Lo que queda al quitar el servicio: un nombre o un teléfono. */
  who: string
  service?: Service
}

/**
 * Separa «María Botox» en persona y servicio con el diccionario del catálogo.
 * Solo sugiere: vincular siempre lo decide una persona.
 */
export function interpretText(text: string, services: readonly Service[]): Interpretation {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const normalized = words.map(normalizeText)
  let best: { from: number; size: number; service: Service } | undefined
  for (const service of services) {
    for (const alias of [...service.aliases, service.name]) {
      const target = normalizeText(alias).split(' ')
      if (best && target.length <= best.size) continue
      const from = normalized.findIndex((_, i) => target.every((word, j) => normalized[i + j] === word))
      if (from >= 0) best = { from, size: target.length, service }
    }
  }
  if (!best) return { who: words.join(' ') }
  const { from, size, service } = best
  return { who: words.filter((_, i) => i < from || i >= from + size).join(' '), service }
}
