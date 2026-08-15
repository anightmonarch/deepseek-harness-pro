import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { describe, expect, it } from 'vitest'

const desktopRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Assert that every non-empty line in a keyless UI copy snapshot remains shipped. */
async function expectCopySnapshot(sourcePath: string, snapshotPath: string): Promise<void> {
  const [source, snapshot] = await Promise.all([
    readFile(sourcePath, 'utf8'),
    readFile(snapshotPath, 'utf8'),
  ])
  for (const line of snapshot.split('\n').map(value => value.trim()).filter(Boolean)) {
    expect(source, `${sourcePath} is missing snapshot line: ${line}`).toContain(line)
  }
}

describe('桌面端 keyless 文案快照', () => {
  it('保留首次启动说明中的安装与安全操作', async () => {
    await expectCopySnapshot(
      join(desktopRoot, 'build', '首次启动说明.html'),
      join(desktopRoot, 'tests', 'snapshots', 'desktop-first-run.expected.md'),
    )
  })

  it('保留本地错误页的错误码和恢复操作', async () => {
    await expectCopySnapshot(
      join(desktopRoot, 'build', 'failure.html'),
      join(desktopRoot, 'tests', 'snapshots', 'desktop-failure.expected.md'),
    )
  })
})
