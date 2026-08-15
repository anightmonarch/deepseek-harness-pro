import { isAbsolute } from 'node:path'
import { existsSync } from 'node:fs'

import type { DesktopRuntimePaths } from './paths.ts'
import { createDesktopFailure, DesktopFailureError, type DesktopFailure, type DesktopFailureCode } from './failure.ts'
import type { HarnessProcess } from './harness-process.ts'
import { HarnessProcessError } from './readiness.ts'

/** Minimal BrowserWindow face owned by the desktop controller. */
export interface DesktopWindow {
  loadURL(url: string): Promise<void>
  show(): void
}

/** Testable dependencies of the desktop controller. */
export interface DesktopControllerOptions {
  readonly runtime: DesktopRuntimePaths
  readonly exists?: (path: string) => boolean
  readonly createHarness: () => HarnessProcess
  readonly createWindow: () => DesktopWindow
  readonly appExit?: () => void
  readonly onFailure?: (failure: DesktopFailure) => void
}

/** Observable controller states. */
type DesktopControllerState = 'idle' | 'starting' | 'ready' | 'failed' | 'stopping' | 'stopped'

/** Public controller face for the Electron main process. */
export interface DesktopController {
  readonly state: DesktopControllerState
  readonly failure: ReturnType<typeof createDesktopFailure> | undefined
  start(): Promise<void>
  retry(): Promise<void>
  quit(): Promise<void>
}

/** Own the startup, window load, retry, and shutdown sequence for one app instance. */
export function createDesktopController(options: DesktopControllerOptions): DesktopController {
  const exists = options.exists ?? existsSync
  const appExit = options.appExit ?? (() => undefined)
  let state: DesktopControllerState = 'idle'
  let failure: ReturnType<typeof createDesktopFailure> | undefined
  let harness: HarnessProcess | undefined
  let window: DesktopWindow | undefined
  let detachHarnessExit: (() => void) | undefined

  return {
    get state() { return state },
    get failure() { return failure },
    start,
    retry,
    quit,
  }

  async function start(): Promise<void> {
    if (state === 'ready') return
    state = 'starting'
    failure = undefined
    try {
      validateRuntime()
      harness = options.createHarness()
      const readiness = await harness.start()
      detachHarnessExit = harness.onExit?.((error) => {
        if (state !== 'ready') return
        failure = createDesktopFailure(errorCode(error), error.message)
        state = 'failed'
        options.onFailure?.(failure)
      })
      window = options.createWindow()
      await window.loadURL(readiness.origin)
      window.show()
      state = 'ready'
    } catch (error) {
      await stopHarness()
      const structured = error instanceof DesktopFailureError
        ? error.failure
        : createDesktopFailure(errorCode(error), error instanceof Error ? error.message : String(error))
      failure = structured
      state = 'failed'
      options.onFailure?.(structured)
      throw new DesktopFailureError(structured)
    }
  }

  async function retry(): Promise<void> {
    await stopHarness()
    window = undefined
    state = 'idle'
    await start()
  }

  async function quit(): Promise<void> {
    state = 'stopping'
    try {
      await stopHarness()
    } catch (error) {
      failure = createDesktopFailure('SHUTDOWN_TIMEOUT', error instanceof Error ? error.message : String(error))
      state = 'failed'
      options.onFailure?.(failure)
      throw new DesktopFailureError(failure)
    }
    state = 'stopped'
    appExit()
  }

  function validateRuntime(): void {
    if (!isAbsolute(options.runtime.node) || !isAbsolute(options.runtime.dshBin)) {
      throw new DesktopFailureError(createDesktopFailure('RUNTIME_INVALID', 'runtime path must be absolute'))
    }
    if (!exists(options.runtime.node) || !exists(options.runtime.dshBin)) {
      throw new DesktopFailureError(createDesktopFailure('RUNTIME_MISSING', 'desktop runtime entry is missing'))
    }
  }

  async function stopHarness(): Promise<void> {
    const current = harness
    harness = undefined
    detachHarnessExit?.()
    detachHarnessExit = undefined
    if (current === undefined) return
    try {
      await current.stop()
    } catch (error) {
      if (state === 'starting') return
      throw error
    }
  }

  function errorCode(error: unknown): DesktopFailureCode {
    if (error instanceof HarnessProcessError && isDesktopFailureCode(error.code)) return error.code
    return 'WEBUI_LOAD_FAILED'
  }
}

function isDesktopFailureCode(value: string): value is DesktopFailureCode {
  return new Set<DesktopFailureCode>([
    'RUNTIME_MISSING',
    'RUNTIME_INVALID',
    'DSH_START_FAILED',
    'DSH_READY_TIMEOUT',
    'DSH_READY_INVALID',
    'WEBUI_LOAD_FAILED',
    'DSH_EXITED',
    'SHUTDOWN_TIMEOUT',
  ]).has(value as DesktopFailureCode)
}
