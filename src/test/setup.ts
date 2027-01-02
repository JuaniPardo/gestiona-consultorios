import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { configure } from '@testing-library/react'
import { vi } from 'vitest'

// Un segundo, lo habitual, no alcanza en las máquinas compartidas de GitHub.
configure({ asyncUtilTimeout: 5_000 })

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
