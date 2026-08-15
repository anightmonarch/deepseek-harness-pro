import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'

/** Run stable, keyless desktop copy snapshots separately from browser journeys. */
export default defineConfig({
  plugins: [tsconfigPaths({
    projects: [fileURLToPath(new URL('../../tsconfig.base.json', import.meta.url))],
  })],
  test: {
    include: ['tests/**/*.snapshot.ts'],
    setupFiles: [fileURLToPath(new URL('../../scripts/test-invariants.ts', import.meta.url))],
  },
})
