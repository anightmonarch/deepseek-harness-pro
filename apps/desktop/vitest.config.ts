import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'

/** Run fast desktop unit tests without loading the repository-wide test inventory. */
export default defineConfig({
  plugins: [tsconfigPaths({
    projects: [fileURLToPath(new URL('../../tsconfig.base.json', import.meta.url))],
  })],
  test: {
    include: ['tests/**/*.spec.ts'],
    setupFiles: [fileURLToPath(new URL('../../scripts/test-invariants.ts', import.meta.url))],
  },
})
