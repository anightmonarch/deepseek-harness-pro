import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { createDesktopFailure, redactDiagnostic } from '../src/failure.ts'

describe('桌面失败信息', () => {
  it('脱敏 API Key 和 Authorization header', () => {
    expect(redactDiagnostic('sk-abc_123 Authorization: Bearer secret-token'))
      .toBe('[REDACTED] Authorization: Bearer [REDACTED]')
  })

  it('创建带稳定错误码的失败对象', () => {
    expect(createDesktopFailure('DSH_START_FAILED', 'spawn failed')).toEqual({
      code: 'DSH_START_FAILED',
      summary: 'Harness 启动失败',
      detail: 'spawn failed',
    })
  })

  it('错误页提供受控的桌面操作协议', async () => {
    const page = await readFile(fileURLToPath(new URL('../build/failure.html', import.meta.url)), 'utf8')
    expect(page).toContain('dsh-error://retry')
    expect(page).toContain('dsh-error://copy')
    expect(page).toContain('dsh-error://logs')
    expect(page).toContain('dsh-error://quit')
  })
})
