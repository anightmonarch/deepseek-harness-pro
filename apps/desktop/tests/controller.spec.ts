import { describe, expect, it } from 'vitest'

import { HarnessProcessError } from '../src/readiness.ts'
import { createDesktopController, type DesktopWindow } from '../src/controller.ts'

const runtime = {
  node: '/runtime/node/bin/node',
  dshBin: '/runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
  patchFile: '/runtime/dsh/shared-data.cordis.patch.yml',
}

class FakeHarness {
  stopCalls = 0
  private exitListener: ((error: HarnessProcessError) => void) | undefined
  constructor(
    private readonly startError?: Error,
    private readonly stopError?: Error,
  ) {}

  async start(): Promise<{ origin: string; port: number }> {
    if (this.startError !== undefined) throw this.startError
    return { origin: 'http://127.0.0.1:43100', port: 43100 }
  }

  async stop(): Promise<void> {
    this.stopCalls += 1
    if (this.stopError !== undefined) throw this.stopError
  }

  onExit(listener: (error: HarnessProcessError) => void): () => void {
    this.exitListener = listener
    return () => { this.exitListener = undefined }
  }

  finishWithError(error: HarnessProcessError): void {
    this.exitListener?.(error)
  }
}

class FakeWindow implements DesktopWindow {
  loadCalls: string[] = []
  showCalls = 0
  constructor(private readonly loadError?: Error) {}

  async loadURL(url: string): Promise<void> {
    this.loadCalls.push(url)
    if (this.loadError !== undefined) throw this.loadError
  }

  show(): void {
    this.showCalls += 1
  }
}

describe('桌面控制器', () => {
  it('按校验、启动、加载、显示顺序完成启动', async () => {
    const harness = new FakeHarness()
    const window = new FakeWindow()
    const controller = createDesktopController({
      runtime,
      exists: () => true,
      createHarness: () => harness,
      createWindow: () => window,
    })

    await controller.start()

    expect(controller.state).toBe('ready')
    expect(window.loadCalls).toEqual(['http://127.0.0.1:43100'])
    expect(window.showCalls).toBe(1)
  })

  it('缺少 runtime 时报告 RUNTIME_MISSING', async () => {
    const controller = createDesktopController({
      runtime,
      exists: path => path === runtime.node,
      createHarness: () => new FakeHarness(),
      createWindow: () => new FakeWindow(),
    })

    await expect(controller.start()).rejects.toMatchObject({ failure: { code: 'RUNTIME_MISSING' } })
  })

  it('runtime 使用相对路径时报告 RUNTIME_INVALID', async () => {
    const controller = createDesktopController({
      runtime: { ...runtime, node: 'runtime/node' },
      exists: () => true,
      createHarness: () => new FakeHarness(),
      createWindow: () => new FakeWindow(),
    })

    await expect(controller.start()).rejects.toMatchObject({ failure: { code: 'RUNTIME_INVALID' } })
  })

  it('启动失败时停止已拥有的进程并报告原始稳定错误码', async () => {
    const harness = new FakeHarness(new HarnessProcessError('DSH_READY_TIMEOUT', 'timeout'))
    const controller = createDesktopController({
      runtime,
      exists: () => true,
      createHarness: () => harness,
      createWindow: () => new FakeWindow(),
    })

    await expect(controller.start()).rejects.toMatchObject({ failure: { code: 'DSH_READY_TIMEOUT' } })
    expect(harness.stopCalls).toBe(1)
    expect(controller.state).toBe('failed')
  })

  it('WebUI 加载失败时不显示窗口并停止进程', async () => {
    const harness = new FakeHarness()
    const window = new FakeWindow(new Error('load failed'))
    const controller = createDesktopController({
      runtime,
      exists: () => true,
      createHarness: () => harness,
      createWindow: () => window,
    })

    await expect(controller.start()).rejects.toMatchObject({ failure: { code: 'WEBUI_LOAD_FAILED' } })
    expect(window.showCalls).toBe(0)
    expect(harness.stopCalls).toBe(1)
  })

  it('ready 后 Harness 退出时进入失败状态', async () => {
    const harness = new FakeHarness()
    const controller = createDesktopController({
      runtime,
      exists: () => true,
      createHarness: () => harness,
      createWindow: () => new FakeWindow(),
    })

    await controller.start()
    harness.finishWithError(new HarnessProcessError('DSH_EXITED', 'code 3'))
    expect(controller.state).toBe('failed')
    expect(controller.failure?.code).toBe('DSH_EXITED')
  })

  it('关闭超时时报告 SHUTDOWN_TIMEOUT 且不提前退出 Electron', async () => {
    const harness = new FakeHarness(undefined, new Error('shutdown timed out'))
    let exited = false
    const controller = createDesktopController({
      runtime,
      exists: () => true,
      createHarness: () => harness,
      createWindow: () => new FakeWindow(),
      appExit: () => { exited = true },
    })

    await controller.start()
    await expect(controller.quit()).rejects.toMatchObject({ failure: { code: 'SHUTDOWN_TIMEOUT' } })
    expect(exited).toBe(false)
    expect(controller.state).toBe('failed')
  })

  it('retry 先关闭旧进程再重新启动，quit 最后退出应用', async () => {
    const first = new FakeHarness()
    const second = new FakeHarness()
    const windows = [new FakeWindow(), new FakeWindow()]
    let index = 0
    let exited = false
    const controller = createDesktopController({
      runtime,
      exists: () => true,
      createHarness: () => index++ === 0 ? first : second,
      createWindow: () => windows[index - 1] ?? new FakeWindow(),
      appExit: () => { exited = true },
    })

    await controller.start()
    await controller.retry()
    expect(first.stopCalls).toBe(1)
    expect(controller.state).toBe('ready')
    await controller.quit()
    expect(second.stopCalls).toBe(1)
    expect(exited).toBe(true)
    expect(controller.state).toBe('stopped')
  })
})
