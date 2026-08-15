import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  assertGeneratedOutputPath,
  assertNoSymlinks,
  materializeRuntimeLinks,
} from './runtime-deploy.ts'

const fixtures: string[] = []

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function fixture(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'dsh-runtime-deploy-'))
  fixtures.push(path)
  return path
}

describe('runtime deploy staging', () => {
  it('把 package 软链接展开为真实目录并删除 deploy 生成的 .bin 链接', async () => {
    const root = await fixture()
    const source = join(root, 'source', 'package')
    const nodeModules = join(root, 'node_modules')
    const packagePath = join(nodeModules, '@scope', 'package')
    const binPath = join(nodeModules, '.bin', 'tool')
    await mkdir(join(source, 'node_modules'), { recursive: true })
    await mkdir(join(nodeModules, '@scope'), { recursive: true })
    await mkdir(join(nodeModules, '.bin'), { recursive: true })
    await writeFile(join(source, 'index.js'), 'export const ok = true\n')
    await writeFile(join(source, 'node_modules', 'must-not-copy.txt'), 'nested\n')
    await symlink(source, packagePath, 'dir')
    await symlink(join(source, 'index.js'), binPath, 'file')

    await materializeRuntimeLinks(nodeModules)

    expect((await lstat(packagePath)).isSymbolicLink()).toBe(false)
    await expect(lstat(binPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(packagePath, 'index.js'), 'utf8')).toBe('export const ok = true\n')
    await expect(lstat(join(packagePath, 'node_modules'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(assertNoSymlinks(nodeModules)).resolves.toBeUndefined()
  })

  it('拒绝清理仓库根和受控目录之外的路径', () => {
    const repoRoot = '/tmp/deepseek-harness-pro'
    const allowed = [join(repoRoot, '.desktop-build'), join(repoRoot, 'apps', 'desktop', 'release')]

    expect(() => assertGeneratedOutputPath(repoRoot, repoRoot, allowed)).toThrow('refusing to clear')
    expect(() => assertGeneratedOutputPath(repoRoot, join(repoRoot, 'notes'), allowed)).toThrow('not an allowed output')
    expect(() => assertGeneratedOutputPath(repoRoot, join(repoRoot, '.desktop-build', 'dsh'), allowed)).not.toThrow()
  })
})
