import { describe, expect, it } from 'vitest'

import { renderProvenance, resolveReleaseOutput, type ProvenanceFacts } from './build-desktop-release.ts'

const facts: ProvenanceFacts = {
  productCommit: 'product-commit',
  upstreamCommit: 'upstream-commit',
  desktopVersion: '0.1.0-rc.1',
  dshVersion: '0.1.0-rc.5',
  nodeVersion: '24.19.0',
  electronVersion: '43.4.0',
  electronBuilderVersion: '26.15.3',
  platform: 'macos',
  arch: 'arm64',
  builtAt: '2026-08-15T00:00:00.000Z',
  dmgSha256: 'a'.repeat(64),
}

describe('桌面 release 流水线', () => {
  it('只允许 release 输出位于受控目录', () => {
    expect(resolveReleaseOutput('/repo', 'apps/desktop/release')).toBe('/repo/apps/desktop/release')
    expect(() => resolveReleaseOutput('/repo', '../outside')).toThrow('controlled output')
  })

  it('生成可复核的 provenance 记录', () => {
    expect(renderProvenance(facts)).toEqual({ schemaVersion: 1, ...facts })
  })
})
