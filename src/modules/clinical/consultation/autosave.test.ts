import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApiError } from '@/core/http/client'
import { Autosaver, type Saved, type SaveState } from './autosave'

/** Servidor mínimo con la misma regla de versiones que la API. */
function server() {
  let stored: Saved<string> = { version: 1, content: '' }
  let next: 'ok' | 'lost' | 'reject' = 'ok'
  const save = vi.fn(async (version: number, content: string) => {
    const mode = next
    next = 'ok'
    if (mode === 'reject') throw new ApiError(500, { code: 'server_error', message: '' })
    if (content !== stored.content) {
      if (version !== stored.version) throw new ApiError(412, { code: 'version_mismatch', message: '', details: { current: stored } })
      stored = { version: version + 1, content }
    }
    if (mode === 'lost') throw new ApiError(0, { code: 'network', message: '' })
    return stored
  })
  return { save, get stored() { return stored }, set stored(v) { stored = v }, fail: (mode: 'lost' | 'reject') => (next = mode) }
}

let api: ReturnType<typeof server>
let states: SaveState[]
let saver: Autosaver<string>
beforeEach(() => {
  vi.useFakeTimers()
  api = server()
  states = []
  saver = new Autosaver({ version: 1, save: api.save, onState: (s) => states.push(s) })
})
afterEach(() => vi.useRealTimers())

it('junta lo que se escribe seguido en un solo guardado', async () => {
  saver.change('a')
  saver.change('ab')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.stored.content).toBe('ab')
  expect(states.at(-1)).toBe('saved')
})

it('guarda también lo escrito mientras se estaba guardando', async () => {
  saver.change('a')
  const flushed = saver.flush()
  saver.change('ab')
  expect(await flushed).toBe(true)
  expect(api.stored.content).toBe('ab')
})

it('reintenta solo después de un fallo', async () => {
  api.fail('reject')
  saver.change('a')
  expect(await saver.flush()).toBe(false)
  expect(states.at(-1)).toBe('error')
  await vi.advanceTimersByTimeAsync(6_000)
  expect(api.stored.content).toBe('a')
})

it('si se guardó sin respuesta y se siguió escribiendo, no inventa un conflicto', async () => {
  api.fail('lost')
  saver.change('a')
  await saver.flush()
  saver.change('ab')
  expect(await saver.flush()).toBe(true)
  expect(api.stored.content).toBe('ab')
  expect(states).not.toContain('conflict')
})

it('ante un cambio de otra ventana se detiene hasta que alguien decida', async () => {
  api.stored = { version: 2, content: 'otra' }
  saver.change('mía')
  expect(await saver.flush()).toBe(false)
  saver.change('mía 2')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(api.stored.content).toBe('otra')
  expect(states.at(-1)).toBe('conflict')
  expect(await saver.keepMine(2)).toBe(true)
  expect(api.stored.content).toBe('mía 2')
})
