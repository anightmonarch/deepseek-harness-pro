import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'

/** Keep packaged Electron tests separate from fast desktop unit tests. */
export default defineConfig({
  plugins: [tsconfigPaths({
    projects: [fileURLToPath(new URL('../../tsconfig.base.json', import.meta.url))],
  })],
  test: {
    include: ['tests/**/*.e2e.ts'],
    setupFiles: [fileURLToPath(new URL('../../scripts/test-invariants.ts', import.meta.url))],
  },
})
