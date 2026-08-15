import { describe, expect, it } from 'vitest'

import { parseReadinessLine } from '../src/readiness.ts'

describe('dsh Web readiness', () => {
  it.each([
    'dsh web: http://localhost:3000',
    'dsh web: http://0.0.0.0:3000',
    'dsh web: http://127.0.0.1:3000/path',
    'dsh web: http://127.0.0.1:0',
    'prefix dsh web: http://127.0.0.1:3000',
  ])('拒绝非法就绪行 %s', (line) => {
    expect(() => parseReadinessLine(`${line}\n`)).toThrow('DSH_READY_INVALID')
  })

  it('接受唯一的本机回环地址和有效端口', () => {
    expect(parseReadinessLine('dsh web: http://127.0.0.1:43100\n'))
      .toEqual({ origin: 'http://127.0.0.1:43100', port: 43100 })
  })
})
