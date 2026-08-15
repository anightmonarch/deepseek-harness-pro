import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { createDesktopLog } from '../src/desktop-log.ts'

describe('桌面日志', () => {
  it('脱敏写入、按大小分卷并淘汰最旧文件', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-desktop-log-'))
    try {
      const log = createDesktopLog({ directory: root, maxBytes: 20, maxFiles: 2 })
      await log.write('first sk-secret')
      await log.write('second Authorization: Bearer token')
      await log.write('third entry')

      const files = (await readdir(root)).sort()
      expect(files).toEqual(['desktop.log', 'desktop.log.1'])
      const contents = await Promise.all(files.map(file => readFile(join(root, file), 'utf8')))
      expect(contents.join('\n')).not.toContain('secret')
      expect(contents.join('\n')).not.toContain('token')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
