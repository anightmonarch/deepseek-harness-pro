import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { promisify } from 'node:util'
import { basename, join, resolve } from 'node:path'

import { discoverDesktopPackageKeys } from './collect-desktop-licenses.ts'
import { assertArm64Only, parseMachOArchitectures } from './verify-desktop-runtime.ts'

const execFileAsync = promisify(execFile)
const root = resolve(import.meta.dirname, '..')
const releaseRoot = resolve(root, 'apps/desktop/release')

/** The parsed subset of `codesign -dv --verbose=4` needed by the release gate. */
export interface SignatureDetails {
  readonly signature: string | undefined
  readonly teamIdentifier: string | undefined
  readonly flags: string | undefined
}

/** Parse codesign diagnostics without depending on their line ordering. */
export function parseSignatureDetails(output: string): SignatureDetails {
  return {
    signature: readField(output, 'Signature'),
    teamIdentifier: readField(output, 'TeamIdentifier'),
    flags: output.match(/^CodeDirectory .*$/mu)?.[0] ?? readField(output, 'flags'),
  }
}

/** Require ad-hoc signing with hardened runtime and no developer team identity. */
export function assertAdHocSignature(details: SignatureDetails): void {
  if (details.signature !== 'adhoc') throw new Error(`verify-desktop-artifact: expected ad-hoc Signature, got ${String(details.signature)}`)
  if (details.teamIdentifier !== undefined && details.teamIdentifier !== 'not set') {
    throw new Error(`verify-desktop-artifact: TeamIdentifier must be absent or not set, got ${details.teamIdentifier}`)
  }
  if (details.flags === undefined || !/runtime/iu.test(details.flags)) {
    throw new Error('verify-desktop-artifact: hardened runtime flag is missing')
  }
}

/** Check provenance fields, referenced Git commits, and the DMG digest. */
export function assertArtifactProvenance(
  value: unknown,
  commits: ReadonlySet<string>,
  actualDmgSha256: string,
): void {
  if (!isRecord(value) || value.schemaVersion !== 1) throw new Error('verify-desktop-artifact: invalid provenance schema')
  for (const field of ['productCommit', 'upstreamCommit', 'desktopVersion', 'dshVersion', 'nodeVersion', 'electronVersion', 'electronBuilderVersion', 'builtAt'] as const) {
    if (typeof value[field] !== 'string' || value[field] === '') throw new Error(`verify-desktop-artifact: provenance field missing: ${field}`)
  }
  if (value.platform !== 'macos' || value.arch !== 'arm64') throw new Error('verify-desktop-artifact: provenance platform must be macos-arm64')
  const productCommit = requiredString(value.productCommit, 'productCommit')
  const upstreamCommit = requiredString(value.upstreamCommit, 'upstreamCommit')
  if (!commits.has(productCommit) || !commits.has(upstreamCommit)) throw new Error('verify-desktop-artifact: provenance commit is not readable from Git')
  if (value.dmgSha256 !== actualDmgSha256) throw new Error('verify-desktop-artifact: provenance DMG hash does not match artifact')
}

async function main(): Promise<void> {
  const dmgPath = await findFile(releaseRoot, path => path.endsWith('.dmg'))
  const appPath = await findFile(releaseRoot, path => path.endsWith('.app'))
  const provenancePath = join(releaseRoot, 'provenance.json')
  const provenance = JSON.parse(await readFile(provenancePath, 'utf8')) as Record<string, unknown>
  const dmgSha256 = createHash('sha256').update(await readFile(dmgPath)).digest('hex')
  const commits = new Set((await git('rev-list', '--all')).split('\n').filter(Boolean))
  assertArtifactProvenance(provenance, commits, dmgSha256)

  await run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
  const signature = await output('codesign', ['-dv', '--verbose=4', appPath])
  assertAdHocSignature(parseSignatureDetails(signature))
  await verifyMachO(appPath)
  await verifyRuntimeLicenses(appPath)
  await run('hdiutil', ['verify', dmgPath])
  await verifyDmgContents(dmgPath)

  const checksumPath = `${dmgPath}.sha256`
  const checksum = (await readFile(checksumPath, 'utf8')).trim().split(/\s+/u)[0]
  if (checksum !== dmgSha256) throw new Error('verify-desktop-artifact: .sha256 file does not match DMG')
  console.log(`verify-desktop-artifact: verified ${dmgPath}`)
}

async function verifyMachO(appPath: string): Promise<void> {
  for (const path of await collectFiles(appPath)) {
    const bytes = await readFile(path)
    if (!isNativeCandidate(path, bytes)) continue
    const description = await output('file', ['-b', path])
    assertArm64Only(parseMachOArchitectures(description), path)
  }
}

async function verifyRuntimeLicenses(appPath: string): Promise<void> {
  const resources = join(appPath, 'Contents', 'Resources')
  if (!existsSync(join(resources, 'runtime', 'node', 'bin', 'node'))) {
    throw new Error('verify-desktop-artifact: bundled Node runtime is missing')
  }
  const runtimeNodeModules = join(resources, 'runtime', 'dsh', 'node_modules')
  if (!existsSync(join(runtimeNodeModules, '@deepseek-ai', 'dsh', 'lib', 'bin.js'))) {
    throw new Error('verify-desktop-artifact: dsh runtime entry is missing')
  }
  const indexPath = join(resources, 'licenses', 'licenses.json')
  const index = JSON.parse(await readFile(indexPath, 'utf8')) as {
    packages?: Array<{ name?: unknown; version?: unknown; files?: unknown }>
    node?: { files?: unknown }
    project?: { files?: unknown }
    electron?: { files?: unknown }
  }
  const expected = await discoverDesktopPackageKeys(runtimeNodeModules)
  const indexed = new Set((index.packages ?? []).map(packageInfo => `${String(packageInfo.name)}@${String(packageInfo.version)}`))
  for (const key of expected) if (!indexed.has(key)) throw new Error(`verify-desktop-artifact: license index misses ${key}`)
  for (const packageInfo of index.packages ?? []) {
    if (!Array.isArray(packageInfo.files)) throw new Error(`verify-desktop-artifact: license files missing for ${String(packageInfo.name)}`)
    const directory = join(resources, 'licenses', 'npm', `${encodeURIComponent(String(packageInfo.name))}@${encodeURIComponent(String(packageInfo.version))}`)
    for (const file of packageInfo.files) {
      if (typeof file !== 'string' || !existsSync(join(directory, file))) throw new Error(`verify-desktop-artifact: license file missing for ${String(packageInfo.name)}: ${String(file)}`)
    }
  }
  if (!Array.isArray(index.node?.files) || !existsSync(join(resources, 'licenses', 'node', 'LICENSE'))) throw new Error('verify-desktop-artifact: Node license is missing')
  if (!Array.isArray(index.project?.files) || !existsSync(join(resources, 'licenses', 'project', 'LICENSE')) || !existsSync(join(resources, 'licenses', 'project', 'THIRD_PARTY_NOTICES.md'))) {
    throw new Error('verify-desktop-artifact: project license notices are missing')
  }
  if (!Array.isArray(index.electron?.files)
    || !existsSync(join(resources, 'licenses', 'electron', 'LICENSE'))
    || !existsSync(join(resources, 'licenses', 'electron', 'LICENSES.chromium.html'))) {
    throw new Error('verify-desktop-artifact: Electron or Chromium license is missing')
  }
  if (!existsSync(join(resources, 'ui', 'failure.html'))) {
    throw new Error('verify-desktop-artifact: desktop failure page is missing')
  }
  const patchPath = join(resources, 'runtime', 'dsh', 'shared-data.cordis.patch.yml')
  if (!existsSync(patchPath)) throw new Error('verify-desktop-artifact: shared data patch is missing')
  const patch = await readFile(patchPath, 'utf8')
  for (const id of ['settings', 'credentials', 'session-persistence-jsonl', 'attachment-local']) {
    if (!new RegExp(`^\\s*- id: ${id}\\s*$`, 'mu').test(patch)) {
      throw new Error(`verify-desktop-artifact: shared data patch misses ${id}`)
    }
  }
  if (patch.includes('/Users/') || patch.includes('apiKey:') || patch.includes('token:')) {
    throw new Error('verify-desktop-artifact: shared data patch contains a development path or secret field')
  }
}

async function verifyDmgContents(dmgPath: string): Promise<void> {
  const attached = await output('hdiutil', ['attach', '-nobrowse', '-readonly', dmgPath])
  const mount = attached.match(/\/Volumes\/[^\n]+/u)?.[0]?.trim()
  if (mount === undefined) throw new Error('verify-desktop-artifact: hdiutil did not report a mount path')
  try {
    if (!existsSync(join(mount, 'DeepSeek Harness Pro.app'))) throw new Error('verify-desktop-artifact: DMG is missing the app')
    if (!existsSync(join(mount, '首次启动说明.html'))) throw new Error('verify-desktop-artifact: DMG is missing 首次启动说明.html')
  } finally {
    await run('hdiutil', ['detach', mount])
  }
}

async function findFile(directory: string, predicate: (path: string) => boolean): Promise<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (predicate(path)) return path
      const nested = await findFile(path, predicate).catch(() => '')
      if (nested !== '') return nested
    } else if (entry.isFile() && predicate(path)) return path
  }
  throw new Error(`verify-desktop-artifact: artifact not found in ${directory}`)
}

async function collectFiles(directory: string): Promise<string[]> {
  const result: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const metadata = await lstat(path)
    if (metadata.isDirectory()) result.push(...await collectFiles(path))
    else if (metadata.isFile()) result.push(path)
  }
  return result
}

function isNativeCandidate(path: string, bytes: Buffer): boolean {
  const lower = basename(path).toLowerCase()
  return lower === 'node' || lower.endsWith('.node')
    || bytes.subarray(0, 4).equals(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]))
    || bytes.subarray(0, 4).equals(Buffer.from([0xca, 0xfe, 0xba, 0xbe]))
}

function readField(output: string, field: string): string | undefined {
  return output.match(new RegExp(`^${field}=(.*)$`, 'mu'))?.[1]?.trim()
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`verify-desktop-artifact: provenance field missing: ${field}`)
  return value
}

async function output(command: string, args: readonly string[]): Promise<string> {
  try {
    const result = await execFileAsync(command, [...args], { encoding: 'utf8' })
    return `${result.stdout}\n${result.stderr}`
  } catch (error) {
    const detail = error as { stdout?: string; stderr?: string; message?: string }
    throw new Error(`verify-desktop-artifact: ${command} ${args.join(' ')} failed: ${detail.stderr ?? detail.stdout ?? detail.message ?? String(error)}`)
  }
}

async function run(command: string, args: readonly string[]): Promise<void> {
  await output(command, args)
}

async function git(...args: string[]): Promise<string> {
  return (await output('git', ['-C', root, ...args])).trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main()
}
