import { isApiError } from '@/core/http/client'

export type SaveState = 'saved' | 'pending' | 'saving' | 'error' | 'conflict'

export interface Saved<T> {
  version: number
  content: T
}

interface AutosaverOptions<T> {
  version: number
  save: (version: number, content: T) => Promise<Saved<T>>
  onState: (state: SaveState) => void
  delayMs?: number
  retryMs?: number
}

/**
 * Guarda solo, de a un pedido por vez y siempre lo último escrito. Ante un
 * fallo reintenta; ante un cambio hecho en otra ventana se detiene y pregunta.
 */
export class Autosaver<T> {
  private version: number
  private latest: T | undefined
  /** Enviado sin respuesta: puede estar guardado. */
  private uncertain: T[] = []
  private dirty = false
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<boolean> | undefined
  private readonly options: AutosaverOptions<T>

  constructor(options: AutosaverOptions<T>) {
    this.options = options
    this.version = options.version
  }

  get currentVersion() {
    return this.version
  }

  get hasUnsaved() {
    return this.dirty
  }

  change(content: T): void {
    this.latest = content
    this.dirty = true
    if (this.stopped) return
    if (!this.running) this.options.onState('pending')
    this.schedule(this.options.delayMs ?? 700)
  }

  /** Guarda ya lo que falte. `true` si quedó todo guardado. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer)
    while (this.running) await this.running
    if (!this.dirty) return true
    if (this.stopped) return false
    this.running = this.run().finally(() => {
      this.running = undefined
    })
    const ok = await this.running
    return ok && this.dirty ? this.flush() : ok
  }

  /** Ante un conflicto, quedarse con lo que está en pantalla. */
  keepMine(version: number): Promise<boolean> {
    this.version = version
    this.stopped = false
    return this.flush()
  }

  /** La consulta se cerró o se descartó: no queda nada por guardar. */
  stop(): void {
    clearTimeout(this.timer)
    this.stopped = true
    this.dirty = false
  }

  private schedule(ms: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), ms)
  }

  private async run(): Promise<boolean> {
    const content = this.latest as T
    this.dirty = false
    this.options.onState('saving')
    try {
      this.version = (await this.options.save(this.version, content)).version
      this.uncertain = []
      if (!this.stopped) this.options.onState(this.dirty ? 'pending' : 'saved')
      return true
    } catch (error) {
      if (this.stopped) return false
      this.dirty = true
      if (isApiError(error, 'version_mismatch')) {
        const current = (error.details as { current: Saved<T> }).current
        // Se había guardado, pero la respuesta no llegó: no hay ningún conflicto.
        if (this.uncertain.some((content) => same(content, current.content))) {
          this.version = current.version
          this.uncertain = []
          return this.run()
        }
        this.stopped = true
        this.options.onState('conflict')
        return false
      }
      if (isApiError(error, 'network')) this.uncertain.push(content)
      this.options.onState('error')
      this.schedule(this.options.retryMs ?? 5_000)
      return false
    }
  }
}

/** Comparación sin orden de campos ni ausentes. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}
