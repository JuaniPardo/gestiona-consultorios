import { getResponse } from 'msw'
import type { Transport } from '@/core/http/transport'
import { handlers } from './handlers'
import { ensureSeeded } from './seed'

const LATENCY_MS = import.meta.env.MODE === 'test' ? 0 : 180

export const mockTransport: Transport = async (request) => {
  await ensureSeeded()
  if (LATENCY_MS) await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
  const response = await getResponse(handlers, request)
  if (!response) throw new Error(`La API simulada no conoce ${request.method} ${new URL(request.url).pathname}`)
  // `HttpResponse.error()` representa un corte de red: `fetch` lanzaría.
  if (response.type === 'error') throw new TypeError('Sin respuesta')
  return response
}
