/** Verify the shipped Web profile selects the same session root and its writer surface. */

import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

interface ConfigRow {
  id?: string
  config?: Record<string, unknown>
}

const repoRoot = resolve(import.meta.dirname, '../../..')
const basePatch = resolve(repoRoot, 'packages/bundle/base/cordis.patch.yml')
const webPatch = resolve(repoRoot, 'packages/bundle/web-app/cordis.patch.yml')

function rows(path: string): ConfigRow[] {
  return loadOverlayPatches('web-session-lease-config', path)
    .flatMap(patch => patch.insert ?? [patch]) as ConfigRow[]
}

describe('Web session writer lease configuration', () => {
  it('keeps the base session root and adds only the Web writer lease in the Web layer', () => {
    const base = rows(basePatch).find(row => row.id === 'session-persistence-jsonl')
    const web = rows(webPatch).find(row => row.id === 'session-persistence-jsonl')

    expect(base?.config?.root).toEqual({ __jsExpr: "dshHomePath('sessions')" })
    expect(base?.config?.writeLease).toBeUndefined()
    expect(web?.config).toEqual({
      root: { __jsExpr: "dshHomePath('sessions')" },
      writeLease: { owner: 'web', heartbeatMs: 2_000, staleAfterMs: 15_000 },
    })
  })
})
