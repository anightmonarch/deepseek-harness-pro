import { describe, expect, it } from 'vitest'

import { signalOwnedProcessGroup } from '../src/process-tree.ts'

describe('桌面 Harness 进程组', () => {
  it.each([0, 1, -1, Number.NaN, Number.POSITIVE_INFINITY])('拒绝非法 pid %s', (pid) => {
    expect(() => { signalOwnedProcessGroup(pid, 'SIGTERM', () => { }) })
      .toThrow('invalid owned process group pid')
  })

  it('只向负 pid 进程组发送信号', () => {
    const calls: Array<{ pid: number; signal: NodeJS.Signals }> = []
    signalOwnedProcessGroup(42, 'SIGTERM', (pid, signal) => { calls.push({ pid, signal }) })
    expect(calls).toEqual([{ pid: -42, signal: 'SIGTERM' }])
  })

  it('只吞掉不存在进程组的 ESRCH', () => {
    expect(() => { signalOwnedProcessGroup(42, 'SIGTERM', () => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' })
    }) }).not.toThrow()
    expect(() => { signalOwnedProcessGroup(42, 'SIGTERM', () => {
      throw Object.assign(new Error('denied'), { code: 'EPERM' })
    }) }).toThrow('denied')
  })
})
