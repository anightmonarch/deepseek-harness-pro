import { describe, expect, it } from 'vitest'

import { assertAdHocSignature, assertArtifactProvenance, parseSignatureDetails } from './verify-desktop-artifact.ts'

describe('桌面产物验证', () => {
  it('识别 ad-hoc hardened runtime 签名且无团队标识', () => {
    const details = parseSignatureDetails(`
Executable=/tmp/DeepSeek Harness Pro.app/Contents/MacOS/DeepSeek Harness Pro
Identifier=io.github.anightmonarch.deepseek-harness-pro
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20500 size=123 flags=0x10000(runtime) hashes=1+3 location=embedded
Signature=adhoc
TeamIdentifier=not set
`)
    expect(() => { assertAdHocSignature(details) }).not.toThrow()
  })

  it('拒绝带团队签名或缺少 hardened runtime 的产物', () => {
    expect(() => { assertAdHocSignature(parseSignatureDetails('Signature=adhoc\nTeamIdentifier=TEAM\nflags=0x0')) })
      .toThrow('TeamIdentifier')
    expect(() => { assertAdHocSignature(parseSignatureDetails('Signature=adhoc\nTeamIdentifier=not set\nflags=0x0')) })
      .toThrow('runtime')
  })

  it('校验 provenance 必须来自当前可读取的 Git 提交和 DMG 哈希', () => {
    expect(() => { assertArtifactProvenance({
      schemaVersion: 1,
      productCommit: 'product',
      upstreamCommit: 'upstream',
      desktopVersion: '0.1.0-rc.1',
      dshVersion: '0.1.0-rc.5',
      nodeVersion: '24.19.0',
      electronVersion: '43.4.0',
      electronBuilderVersion: '26.15.3',
      platform: 'macos',
      arch: 'arm64',
      builtAt: '2026-08-15T00:00:00.000Z',
      dmgSha256: 'a'.repeat(64),
    }, new Set(['product', 'upstream']), 'a'.repeat(64)) }).not.toThrow()
  })
})
