import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { vi } from 'vitest'

// jsdom no trae estas API, que Mantine necesita.
vi.stubGlobal(
  'matchMedia',
  vi.fn((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })),
)
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
Element.prototype.scrollIntoView = () => {}
URL.createObjectURL = () => 'blob:prueba'
URL.revokeObjectURL = () => {}
// Sin medidas, todo queda fuera de la pantalla y Mantine oculta los menús apenas los ubica.
Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1024 })
Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 768 })
Element.prototype.getBoundingClientRect = () => new DOMRect(100, 100, 100, 40)
