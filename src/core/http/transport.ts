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
    // Escrito acá y no con IS_DEMO: así la versión real se compila sin la API simulada.
    import.meta.env.VITE_API_MODE !== 'http'
      ? import('@/mocks/transport').then((m) => m.mockTransport)
      : Promise.resolve((request: Request) => fetch(request))
  return transport
}
