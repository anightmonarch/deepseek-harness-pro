import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  assertArm64Only,
  parseMachOArchitectures,
  pruneNonArm64Prebuilds,
  verifyDesktopRuntime,
} from './verify-desktop-runtime.ts'

const fixtures: string[] = []

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function runtimeFixture(): Promise<{ root: string; checkout: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-runtime-verify-'))
  const checkout = join(root, 'checkout')
  fixtures.push(root)
  await mkdir(join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true })
  await writeFile(join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), 'console.log("ready")\n')
  return { root, checkout }
}

describe('desktop runtime verifier', () => {
  it('报告运行目录中的第一个软链接', async () => {
    const fixture = await runtimeFixture()
    const outside = join(fixture.root, 'outside')
    await writeFile(outside, 'outside\n')
    await symlink(outside, join(fixture.root, 'node_modules', 'bad-link'), 'file')

    await expect(verifyDesktopRuntime(fixture.root, fixture.checkout)).rejects.toThrow('symbolic link')
  })

  it('报告打包文本中的 checkout 绝对路径', async () => {
    const fixture = await runtimeFixture()
    await writeFile(
      join(fixture.root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'diagnostic.js'),
      `source=${fixture.checkout}\n`,
    )

    await expect(verifyDesktopRuntime(fixture.root, fixture.checkout)).rejects.toThrow('development path')
  })

  it('只接受单一 arm64 Mach-O', () => {
    expect(parseMachOArchitectures('Mach-O 64-bit executable arm64')).toEqual(['arm64'])
    expect(parseMachOArchitectures('Mach-O universal binary with 2 architectures: [x86_64:...] [arm64:...]'))
      .toEqual(['x86_64', 'arm64'])
    expect(() => { assertArm64Only(['x86_64'], '/runtime/node') }).toThrow('arm64')
    expect(() => { assertArm64Only(['arm64', 'x86_64'], '/runtime/native.node') }).toThrow('universal')
  })

  it('裁剪预构建包中不属于 darwin-arm64 的平台目录', async () => {
    const fixture = await runtimeFixture()
    const prebuilds = join(fixture.root, 'node_modules', 'native-package', 'prebuilds')
    await Promise.all([
      mkdir(join(prebuilds, 'darwin-arm64'), { recursive: true }),
      mkdir(join(prebuilds, 'darwin-x64'), { recursive: true }),
      mkdir(join(prebuilds, 'win32-arm64'), { recursive: true }),
    ])

    await pruneNonArm64Prebuilds(fixture.root)

    expect(existsSync(join(prebuilds, 'darwin-arm64'))).toBe(true)
    expect(existsSync(join(prebuilds, 'darwin-x64'))).toBe(false)
    expect(existsSync(join(prebuilds, 'win32-arm64'))).toBe(false)
  })
})
