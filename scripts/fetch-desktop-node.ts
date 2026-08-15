import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const lockPath = resolve(root, 'apps/desktop-runtime/node.lock.json')
const buildRoot = resolve(root, '.desktop-build')
const downloadRoot = resolve(buildRoot, 'downloads')
const nodeRoot = resolve(buildRoot, 'node')

/** Fixed official Node archive metadata used by the macOS desktop build. */
export interface NodeLock {
  /** Node semver without a leading `v`. */
  readonly version: string
  /** Locked operating-system identifier. */
  readonly platform: 'darwin'
  /** Locked CPU identifier. */
  readonly arch: 'arm64'
  /** Archive filename at the official Node distribution host. */
  readonly archive: string
  /** HTTPS URL for the archive. */
  readonly url: string
  /** Lowercase SHA-256 digest of the archive bytes. */
  readonly sha256: string
}

/**
 * Assert that bytes match a locked SHA-256 digest.
 * @param bytes - downloaded archive bytes.
 * @param expected - expected lowercase or uppercase hexadecimal digest.
 * @throws when the digest does not match.
 */
export function assertSha256(bytes: Uint8Array, expected: string): void {
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== expected.toLowerCase()) {
    throw new Error(`fetch-desktop-node: checksum mismatch: expected ${expected}, got ${actual}`)
  }
}

/**
 * Validate the supported platform and self-consistency of a Node lock object.
 * @param input - parsed JSON value.
 * @returns the validated darwin-arm64 lock.
 * @throws when the lock is malformed or targets another platform.
 */
export function validateNodeLock(input: unknown): NodeLock {
  if (!isRecord(input)) throw new Error('fetch-desktop-node: node lock must be an object')
  const version = input.version
  const platform = input.platform
  const arch = input.arch
  const archive = input.archive
  const url = input.url
  const sha256 = input.sha256
  if (platform !== 'darwin' || arch !== 'arm64') {
    throw new Error(`fetch-desktop-node: lock must target darwin-arm64, got ${String(platform)}-${String(arch)}`)
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error(`fetch-desktop-node: invalid Node version ${String(version)}`)
  }
  const expectedArchive = `node-v${version}-darwin-arm64.tar.gz`
  const expectedUrl = `https://nodejs.org/dist/v${version}/${expectedArchive}`
  if (archive !== expectedArchive || url !== expectedUrl) {
    throw new Error('fetch-desktop-node: archive and URL do not match the locked darwin-arm64 Node version')
  }
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/iu.test(sha256)) {
    throw new Error('fetch-desktop-node: sha256 must be 64 hexadecimal characters')
  }
  return {
    version,
    platform: 'darwin',
    arch: 'arm64',
    archive,
    url,
    sha256: sha256.toLowerCase(),
  }
}

/**
 * Create the controlled directories used by the Node fetch step.
 * @param buildDirectory - the repository-local desktop build output root.
 * @returns a promise that resolves after the downloads directory exists.
 */
export async function ensureDesktopBuildDirectories(buildDirectory: string): Promise<void> {
  await mkdir(resolve(buildDirectory, 'downloads'), { recursive: true })
}

async function fetchDesktopNode(): Promise<void> {
  const lock = validateNodeLock(JSON.parse(await readFile(lockPath, 'utf8')))
  await ensureDesktopBuildDirectories(buildRoot)
  const archivePath = resolve(downloadRoot, lock.archive)
  const partialPath = `${archivePath}.part`
  await rm(partialPath, { force: true })
  const response = await fetch(lock.url)
  if (!response.ok) throw new Error(`fetch-desktop-node: download failed with HTTP ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  assertSha256(bytes, lock.sha256)
  await writeFile(partialPath, bytes)
  await rename(partialPath, archivePath)

  const extractionRoot = await mkdtemp(join(buildRoot, 'node-extract-'))
  try {
    await run('tar', ['-xzf', archivePath, '--strip-components=1', '-C', extractionRoot])
    await run(join(extractionRoot, 'bin', 'node'), ['--version'], `v${lock.version}`)
    const previousRoot = `${nodeRoot}.previous-${process.pid}`
    await rm(previousRoot, { recursive: true, force: true })
    if (existsSync(nodeRoot)) await rename(nodeRoot, previousRoot)
    try {
      await rename(extractionRoot, nodeRoot)
    } catch (error) {
      if (existsSync(previousRoot)) await rename(previousRoot, nodeRoot)
      throw error
    }
    await rm(previousRoot, { recursive: true, force: true })
  } finally {
    await rm(extractionRoot, { recursive: true, force: true })
  }
  console.log(`fetch-desktop-node: installed Node v${lock.version} at ${nodeRoot}`)
}

async function run(command: string, args: readonly string[], expectedStdout?: string): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, [...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Uint8Array[] = []
    const stderr: Uint8Array[] = []
    child.stdout.on('data', (chunk) => { stdout.push(Buffer.from(chunk)) })
    child.stderr.on('data', (chunk) => { stderr.push(Buffer.from(chunk)) })
    child.once('error', (error) => { reject(new Error(`fetch-desktop-node: ${command} failed to spawn: ${error.message}`)) })
    child.once('exit', (code, signal) => {
      const output = Buffer.concat(stdout).toString('utf8').trim()
      if (code === 0 && (expectedStdout === undefined || output === expectedStdout)) {
        resolvePromise()
        return
      }
      const cause = code === null ? `signal ${signal ?? 'unknown'}` : `exit code ${code}`
      const detail = Buffer.concat(stderr).toString('utf8').trim()
      reject(new Error(`fetch-desktop-node: ${command} ${cause}: ${detail || output}`))
    })
  })
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await fetchDesktopNode()
}
