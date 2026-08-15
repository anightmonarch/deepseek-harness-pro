import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'

import type { DesktopRuntimePaths } from './paths.ts'
import { HarnessProcessError, parseReadinessLine, type DshReadiness } from './readiness.ts'
import { signalOwnedProcessGroup, type KillProcessGroup } from './process-tree.ts'

/** Minimal child-process face needed by the lifecycle owner and its tests. */
export interface SpawnedHarnessProcess {
  readonly pid?: number | undefined
  readonly stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  readonly stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  readonly exitCode: number | null
  once(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
}

/** Spawn function seam kept outside the lifecycle state machine for tests. */
type SpawnHarness = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => SpawnedHarnessProcess

/** Inputs required to own one independent dsh Web process group. */
export interface HarnessProcessOptions {
  readonly runtime: DesktopRuntimePaths
  readonly cwd: string
  readonly dshHome: string
  readonly patchFile?: string
  readonly sharedHome?: string
  readonly settingsFile?: string
  readonly credentialsFile?: string
  readonly sessionsDir?: string
  readonly env?: NodeJS.ProcessEnv
  readonly readinessTimeoutMs?: number
  readonly shutdownTimeoutMs?: number
  readonly stderrLimitBytes?: number
  readonly spawn?: SpawnHarness
  readonly signalProcessGroup?: KillProcessGroup
}

/** Lifecycle operations for the process group backing one desktop window. */
export interface HarnessProcess {
  start(): Promise<DshReadiness>
  stop(): Promise<void>
  onExit?(listener: (error: HarnessProcessError) => void): () => void
}

/** Create a process owner that starts and stops the independent dsh Web runtime. */
export function createHarnessProcess(options: HarnessProcessOptions): HarnessProcess {
  const spawnProcess = options.spawn ?? ((command, args, spawnOptions) => nodeSpawn(command, [...args], spawnOptions))
  const signalProcessGroup = options.signalProcessGroup ?? signalOwnedProcessGroup
  const readinessTimeoutMs = options.readinessTimeoutMs ?? 30_000
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? 10_000
  const stderrLimitBytes = options.stderrLimitBytes ?? 64 * 1024
  let child: SpawnedHarnessProcess | undefined
  let startPromise: Promise<DshReadiness> | undefined
  let stopPromise: Promise<void> | undefined
  const exitListeners = new Set<(error: HarnessProcessError) => void>()
  let ready = false

  return {
    start(): Promise<DshReadiness> {
      if (startPromise !== undefined) return startPromise
      startPromise = startOwnedProcess()
      return startPromise
    },
    stop(): Promise<void> {
      if (stopPromise !== undefined) return stopPromise
      stopPromise = stopOwnedProcess()
      return stopPromise
    },
    onExit(listener: (error: HarnessProcessError) => void): () => void {
      exitListeners.add(listener)
      return () => exitListeners.delete(listener)
    },
  }

  function startOwnedProcess(): Promise<DshReadiness> {
    return new Promise<DshReadiness>((resolve, reject) => {
      const environment: NodeJS.ProcessEnv = {
        ...process.env,
        ...options.env,
        DSH_HOME: options.dshHome,
        DSH_TELEMETRY_DISABLED: '1',
      }
      if (options.sharedHome !== undefined) environment.DSH_SHARED_HOME = options.sharedHome
      if (options.settingsFile !== undefined) environment.DSH_SHARED_SETTINGS_FILE = options.settingsFile
      if (options.credentialsFile !== undefined) environment.DSH_SHARED_CREDENTIALS_FILE = options.credentialsFile
      if (options.sessionsDir !== undefined) environment.DSH_SHARED_SESSIONS_DIR = options.sessionsDir
      delete environment.ELECTRON_RUN_AS_NODE

      let pending = ''
      let settled = false
      let stderrBytes = 0
      const timeout = setTimeout(() => { fail(new HarnessProcessError('DSH_READY_TIMEOUT', 'dsh Web readiness timed out')) }, readinessTimeoutMs)
      const finish = (readiness: DshReadiness): void => {
        if (settled) return
        settled = true
        ready = true
        clearTimeout(timeout)
        resolve(readiness)
      }
      const fail = (error: Error): void => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        reject(error)
      }

      try {
        const args = [
          options.runtime.dshBin,
          'web',
          '--host',
          '127.0.0.1',
          '--port',
          '0',
        ]
        if (options.patchFile !== undefined) args.push('--patch', options.patchFile)
        const spawned = spawnProcess(options.runtime.node, args, {
          cwd: options.cwd,
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: environment,
        })
        child = spawned
        spawned.stdout?.on('data', (chunk) => {
          pending += Buffer.from(chunk).toString('utf8')
          if (pending.length > stderrLimitBytes) {
            fail(new HarnessProcessError('DSH_START_FAILED', 'stdout readiness buffer exceeded its limit'))
            return
          }
          const lines = pending.split('\n')
          pending = lines.pop() ?? ''
          for (const line of lines) {
            if (!line.includes('dsh web:')) continue
            try {
              finish(parseReadinessLine(line))
            } catch (error) {
              fail(error instanceof Error ? error : new Error(String(error)))
            }
            if (settled) return
          }
        })
        spawned.stderr?.on('data', (chunk) => {
          stderrBytes += Buffer.byteLength(Buffer.from(chunk).toString('utf8'))
          if (stderrBytes > stderrLimitBytes) {
            fail(new HarnessProcessError('DSH_START_FAILED', 'stderr buffer exceeded its limit'))
          }
        })
        spawned.once('error', (error) => { fail(new HarnessProcessError('DSH_START_FAILED', error.message)) })
        spawned.once('exit', (code, signal) => {
          if (ready) {
            const error = new HarnessProcessError(
              'DSH_EXITED',
              code === null ? `dsh exited with signal ${signal ?? 'unknown'}` : `dsh exited with code ${code}`,
            )
            for (const listener of exitListeners) listener(error)
            return
          }
          if (!settled) {
            fail(new HarnessProcessError(
              'DSH_EXITED',
              code === null ? `dsh exited with signal ${signal ?? 'unknown'}` : `dsh exited with code ${code}`,
            ))
          }
        })
      } catch (error) {
        fail(new HarnessProcessError('DSH_START_FAILED', String(error)))
        return
      }
    })
  }

  async function stopOwnedProcess(): Promise<void> {
    const current = child
    if (current === undefined || current.exitCode !== null) return
    const pid = current.pid
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1) {
      throw new HarnessProcessError('SHUTDOWN_FAILED', `invalid child pid ${String(pid)}`)
    }

    signalProcessGroup(pid, 'SIGTERM')
    if (await waitForExit(current, shutdownTimeoutMs)) return
    signalProcessGroup(pid, 'SIGKILL')
  }
}

async function waitForExit(child: SpawnedHarnessProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null) return true
  return await new Promise<boolean>((resolve) => {
    const timeout = setTimeout(() => { resolve(false) }, timeoutMs)
    child.once('exit', () => {
      clearTimeout(timeout)
      resolve(true)
    })
  })
}
