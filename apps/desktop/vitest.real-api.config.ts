import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'

/** Run only the opt-in real-provider desktop journey. */
export default defineConfig({
  plugins: [tsconfigPaths({
    projects: [fileURLToPath(new URL('../../tsconfig.base.json', import.meta.url))],
  })],
  test: {
    include: ['tests/desktop-real-api.e2e.ts'],
    setupFiles: [fileURLToPath(new URL('../../scripts/test-invariants.ts', import.meta.url))],
  },
})
