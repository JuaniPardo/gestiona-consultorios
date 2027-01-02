import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/** Compila la API y corre sus pruebas. Comparte reglas y tipos con la app, sin la pantalla. */
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  publicDir: false,
  ssr: { noExternal: true, external: ['pg', 'sharp'] },
  build: {
    ssr: true,
    outDir: 'dist-server',
    target: 'node22',
    rolldownOptions: { input: { index: 'server/src/index.ts', cli: 'server/src/cli.ts' } },
  },
  test: {
    environment: 'node',
    include: ['server/test/**/*.test.ts'],
    globalSetup: ['server/test/database.ts'],
    testTimeout: 20_000,
  },
})
