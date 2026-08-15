import { lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  assertSha256,
  ensureDesktopBuildDirectories,
  validateNodeLock,
  type NodeLock,
} from './fetch-desktop-node.ts'

const validLock: NodeLock = {
  version: '24.19.0',
  platform: 'darwin',
  arch: 'arm64',
  archive: 'node-v24.19.0-darwin-arm64.tar.gz',
  url: 'https://nodejs.org/dist/v24.19.0/node-v24.19.0-darwin-arm64.tar.gz',
  sha256: '8294b7aa9b03997481c06babf1e8b270c859358f27da57a11509afe537ac381d',
}

const fixtures: string[] = []

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('desktop Node lock', () => {
  it('创建受控下载目录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-node-fetch-'))
    fixtures.push(root)

    await ensureDesktopBuildDirectories(root)

    expect((await lstat(join(root, 'downloads'))).isDirectory()).toBe(true)
  })

  it('拒绝 checksum 不匹配的 Node 归档', () => {
    expect(() => { assertSha256(new TextEncoder().encode('wrong'), '0'.repeat(64)) })
      .toThrow('checksum mismatch')
  })

  it('拒绝非 darwin-arm64 锁文件', () => {
    expect(() => { validateNodeLock({ ...validLock, arch: 'x64' }) })
      .toThrow('darwin-arm64')
  })

  it('接受固定的官方 Node 归档信息', () => {
    expect(validateNodeLock(validLock)).toEqual(validLock)
  })
})
