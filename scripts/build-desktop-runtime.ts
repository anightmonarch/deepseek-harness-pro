import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { copyFile } from 'node:fs/promises'

import { deployWorkspaceRuntime, materializeRuntimeLinks } from './runtime-deploy.ts'
import { pruneNonArm64Prebuilds, verifyDesktopRuntime } from './verify-desktop-runtime.ts'

const root = resolve(import.meta.dirname, '..')
const buildRoot = resolve(root, '.desktop-build')
const dshRoot = resolve(buildRoot, 'dsh')
const nodeRoot = resolve(buildRoot, 'node')
const runtimeConfigPath = resolve(root, 'apps/desktop-runtime/runtime.json')

interface RuntimeConfig {
  readonly schemaVersion: 1
  readonly entryPackage: string
  readonly entryRelativePath: string
  readonly profile: 'web'
}

/** Build and smoke-test the standalone dsh runtime used by the desktop app. */
async function main(): Promise<void> {
  const config = await readRuntimeConfig()
  await run('verify desktop runtime manifest', 'pnpm', ['run', 'verify-desktop-runtime-manifest'])
  await run('build official runtime', 'pnpm', ['run', 'build'])
  await run('fetch desktop Node', 'pnpm', ['run', 'fetch-desktop-node'])
  let deploymentStarted = false
  try {
    deploymentStarted = true
    await deployWorkspaceRuntime({
      repoRoot: root,
      deployRootPackage: '@deepseek-ai/dsh-desktop-runtime',
      target: dshRoot,
      allowedOutputRoots: [buildRoot],
      legacyHoistSource: resolve(root, 'apps', 'desktop-runtime', 'node_modules'),
    })

    await pruneNonArm64Prebuilds(dshRoot)
    await materializeRuntimeLinks(nodeRoot)
    await verifyDesktopRuntime(dshRoot, root)
    await copyFile(resolve(root, 'apps/desktop-runtime/shared-data.cordis.patch.yml'), join(dshRoot, 'shared-data.cordis.patch.yml'))
    await verifyDesktopRuntime(nodeRoot, root)
    const nodePath = join(nodeRoot, 'bin', 'node')
    const dshBin = join(dshRoot, 'node_modules', config.entryPackage, config.entryRelativePath)
    if (!existsSync(nodePath) || !existsSync(dshBin)) {
      throw new Error(`build-desktop-runtime: runtime entry is missing: ${nodePath} or ${dshBin}`)
    }
    await smokeWeb(nodePath, dshBin, config.profile)
    console.log(`build-desktop-runtime: verified standalone ${config.profile} runtime at ${dshRoot}`)
  } finally {
    if (deploymentStarted) {
      await run('restore workspace dependencies', 'pnpm', ['install', '--frozen-lockfile', '--prod=false'])
    }
  }
}

async function readRuntimeConfig(): Promise<RuntimeConfig> {
  const parsed = JSON.parse(await readFile(runtimeConfigPath, 'utf8')) as Partial<RuntimeConfig>
  if (
    parsed.schemaVersion !== 1
    || typeof parsed.entryPackage !== 'string'
    || parsed.entryRelativePath !== 'lib/bin.js'
    || parsed.profile !== 'web'
  ) {
    throw new Error(`build-desktop-runtime: invalid runtime config ${runtimeConfigPath}`)
  }
  return parsed as RuntimeConfig
}

async function smokeWeb(nodePath: string, dshBin: string, profile: string): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-desktop-runtime-home-'))
  const dshHome = join(home, 'dsh')
  await mkdir(dshHome, { recursive: true, mode: 0o700 })
  const child = spawn(nodePath, [dshBin, profile, '--host', '127.0.0.1', '--port', '0'], {
    cwd: home,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      HOME: home,
      DSH_HOME: dshHome,
      DSH_TELEMETRY_DISABLED: '1',
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    },
  })
  const stderr: Uint8Array[] = []
  child.stderr.on('data', (chunk) => { stderr.push(Buffer.from(chunk)) })
  const originPromise = waitForOrigin(child)
  try {
    const origin = await originPromise
    const response = await fetch(origin)
    if (response.status !== 200) throw new Error(`build-desktop-runtime: web smoke returned HTTP ${response.status}`)
    await stopChild(child)
    await expectClosed(origin)
  } catch (error) {
    await stopChild(child).catch(() => undefined)
    const detail = Buffer.concat(stderr).toString('utf8').trim()
    throw new Error(`build-desktop-runtime: standalone web smoke failed: ${String(error)}${detail === '' ? '' : `\nstderr: ${detail}`}`)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

async function waitForOrigin(child: ReturnType<typeof spawn>): Promise<string> {
  const stdout = child.stdout
  if (stdout === null) throw new Error('build-desktop-runtime: dsh stdout is unavailable')
  return await new Promise<string>((resolvePromise, reject) => {
    let pending = ''
    const timeout = setTimeout(() => { reject(new Error('web readiness timeout')) }, 30_000)
    const finish = (error?: Error, origin?: string): void => {
      clearTimeout(timeout)
      if (error !== undefined) reject(error)
      else if (origin !== undefined) resolvePromise(origin)
    }
    stdout.on('data', (chunk) => {
      pending += Buffer.from(chunk).toString('utf8')
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        const match = /^dsh web: (http:\/\/127\.0\.0\.1:[1-9]\d{0,4})$/u.exec(line.trim())
        if (match?.[1] !== undefined) {
          finish(undefined, match[1])
          return
        }
      }
    })
    child.once('error', (error) => { finish(new Error(`dsh spawn failed: ${error.message}`)) })
    child.once('exit', (code, signal) => {
      finish(new Error(`dsh exited before readiness (${code === null ? `signal ${signal ?? 'unknown'}` : `code ${code}`})`))
    })
  })
}

async function stopChild(child: ReturnType<typeof spawn>): Promise<void> {
  const childPid = child.pid
  if (typeof childPid !== 'number' || !Number.isSafeInteger(childPid) || childPid <= 1) return
  const pid = childPid
  try {
    process.kill(-pid, 'SIGTERM')
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ESRCH') throw error
  }
  await new Promise<void>((resolvePromise, reject) => {
    const timeout = setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch (error) {
        if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ESRCH') {
          reject(error instanceof Error ? error : new Error(String(error)))
          return
        }
      }
      resolvePromise()
    }, 10_000)
    if (child.exitCode !== null) {
      clearTimeout(timeout)
      resolvePromise()
      return
    }
    child.once('exit', () => {
      clearTimeout(timeout)
      resolvePromise()
    })
  })
}

async function expectClosed(origin: string): Promise<void> {
  try {
    await fetch(origin)
  } catch {
    return
  }
  throw new Error(`build-desktop-runtime: web origin remains reachable after shutdown: ${origin}`)
}

async function run(label: string, command: string, args: readonly string[]): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd: root, stdio: 'inherit', env: { ...process.env, CI: 'true' } })
    child.once('error', (error) => { reject(new Error(`build-desktop-runtime: ${label} failed to spawn: ${error.message}`)) })
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise()
        return
      }
      reject(new Error(`build-desktop-runtime: ${label} failed (${code === null ? `signal ${signal ?? 'unknown'}` : `exit code ${code}`})`))
    })
  })
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main()
}
