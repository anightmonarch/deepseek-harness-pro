import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'

import { createHarnessProcess, type SpawnedHarnessProcess } from '../src/harness-process.ts'

class FakeStream extends EventEmitter {}

class FakeChild extends EventEmitter implements SpawnedHarnessProcess {
  readonly pid = 4242
  readonly stdout = new FakeStream()
  readonly stderr = new FakeStream()
  exitCode: number | null = null

  finish(code = 0): void {
    this.exitCode = code
    this.emit('exit', code, null)
  }
}

function fixture(): { child: FakeChild; signals: Array<{ pid: number; signal: NodeJS.Signals }> } {
  const child = new FakeChild()
  const signals: Array<{ pid: number; signal: NodeJS.Signals }> = []
  return { child, signals }
}

function harness(
  child: FakeChild,
  signals: Array<{ pid: number; signal: NodeJS.Signals }>,
  options: { readinessTimeoutMs?: number; shutdownTimeoutMs?: number } = {},
) {
  const calls: Array<{ command: string; args: readonly string[]; env: NodeJS.ProcessEnv }> = []
  const process = createHarnessProcess({
    runtime: {
      node: '/App/Contents/Resources/runtime/node/bin/node',
      dshBin: '/App/Contents/Resources/runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
      patchFile: '/App/Contents/Resources/runtime/dsh/shared-data.cordis.patch.yml',
    },
    cwd: '/tmp/dsh-home',
    dshHome: '/tmp/dsh-home/dsh',
    readinessTimeoutMs: options.readinessTimeoutMs ?? 100,
    shutdownTimeoutMs: options.shutdownTimeoutMs ?? 100,
    spawn: (command, args, spawnOptions) => {
      calls.push({ command, args, env: spawnOptions.env ?? {} })
      return child
    },
    signalProcessGroup: (pid, signal) => signals.push({ pid, signal }),
  })
  return { process, calls }
}

describe('桌面 Harness 进程生命周期', () => {
  it('使用独立 Node、部署 dsh 和桌面 DSH_HOME 启动', async () => {
    const { child, signals } = fixture()
    const { process, calls } = harness(child, signals)
    const ready = process.start()

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      command: '/App/Contents/Resources/runtime/node/bin/node',
      args: [
        '/App/Contents/Resources/runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
        'web',
        '--host',
        '127.0.0.1',
        '--port',
        '0',
      ],
    })
    expect(calls[0]?.env).toMatchObject({ DSH_HOME: '/tmp/dsh-home/dsh' })
    expect(calls[0]?.env.ELECTRON_RUN_AS_NODE).toBeUndefined()

    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:43100\n'))
    await expect(ready).resolves.toEqual({ origin: 'http://127.0.0.1:43100', port: 43100 })

    const firstStop = process.stop()
    expect(process.stop()).toBe(firstStop)
    expect(signals).toEqual([{ pid: 4242, signal: 'SIGTERM' }])
    child.finish()
    await firstStop
  })

  it('通过 patch 和共享路径启动，而不把共享目录替换为 DSH_HOME', async () => {
    const { child, signals } = fixture()
    const calls: Array<{ command: string; args: readonly string[]; env: NodeJS.ProcessEnv }> = []
    const process = createHarnessProcess({
      runtime: { node: '/node', dshBin: '/dsh', patchFile: '/runtime/shared-data.cordis.patch.yml' }, cwd: '/private', dshHome: '/private/dsh',
      patchFile: '/private/dsh/shared-data.cordis.patch.yml',
      sharedHome: '/shared', settingsFile: '/shared/settings.json',
      credentialsFile: '/shared/credentials.json', sessionsDir: '/shared/sessions',
      spawn: (command, args, spawnOptions) => { calls.push({ command, args, env: spawnOptions.env ?? {} }); return child },
      signalProcessGroup: (pid, signal) => signals.push({ pid, signal }),
    })
    const ready = process.start()
    expect(calls[0]?.args).toEqual([
      '/dsh', 'web', '--patch', '/private/dsh/shared-data.cordis.patch.yml',
      '--host', '127.0.0.1', '--port', '0',
    ])
    expect(calls[0]?.env).toMatchObject({
      DSH_HOME: '/private/dsh', DSH_SHARED_HOME: '/shared',
      DSH_SHARED_SETTINGS_FILE: '/shared/settings.json',
      DSH_SHARED_CREDENTIALS_FILE: '/shared/credentials.json',
      DSH_SHARED_SESSIONS_DIR: '/shared/sessions',
    })
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:43100\n'))
    await ready
  })

  it('拒绝非法 readiness 并报告稳定错误码', async () => {
    const { child, signals } = fixture()
    const { process } = harness(child, signals)
    const ready = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://localhost:3000\n'))
    await expect(ready).rejects.toThrow('DSH_READY_INVALID')
  })

  it('在 readiness 超时后失败', async () => {
    const { child, signals } = fixture()
    const { process } = harness(child, signals, { readinessTimeoutMs: 1 })
    await expect(process.start()).rejects.toThrow('DSH_READY_TIMEOUT')
    child.finish()
  })

  it('关闭超时后升级为 SIGKILL', async () => {
    const { child, signals } = fixture()
    const { process } = harness(child, signals, { shutdownTimeoutMs: 1 })
    const ready = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:43100\n'))
    await ready
    await process.stop()
    expect(signals).toEqual([
      { pid: 4242, signal: 'SIGTERM' },
      { pid: 4242, signal: 'SIGKILL' },
    ])
  })

  it('限制 stderr 缓冲区大小', async () => {
    const { child, signals } = fixture()
    const { process } = harness(child, signals)
    const ready = process.start()
    child.stderr.emit('data', Buffer.alloc(64 * 1024 + 1, 'x'))
    await expect(ready).rejects.toThrow('DSH_START_FAILED')
  })

  it('ready 后子进程退出时通知监听者', async () => {
    const { child, signals } = fixture()
    const { process } = harness(child, signals)
    const exits: Error[] = []
    process.onExit?.(error => exits.push(error))
    const ready = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:43100\n'))
    await ready
    child.finish(3)
    expect(exits).toHaveLength(1)
    expect(exits[0]?.message).toContain('DSH_EXITED')
  })
})
