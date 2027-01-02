export type Transport = (request: Request) => Promise<Response>

/**
 * Único punto donde se decide entre la API simulada y la real.
 *
 * En modo demo los handlers de MSW se ejecutan dentro de la página, sin su
 * service worker. Así la app instalada usa un solo service worker (el de la
 * PWA) y Safari no puede descartar el simulador al ir y volver de WhatsApp.
 */
let transport: Promise<Transport> | undefined

export function getTransport(): Promise<Transport> {
  transport ??=
    import.meta.env.VITE_API_MODE === 'http'
      ? Promise.resolve((request: Request) => fetch(request))
      : import('@/mocks/transport').then((m) => m.mockTransport)
  return transport
}
