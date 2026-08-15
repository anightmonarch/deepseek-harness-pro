import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, readFile, readdir, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { basename, join, resolve } from 'node:path'

import { assertNoSymlinks } from './runtime-deploy.ts'

const execFileAsync = promisify(execFile)
const MACHO_ARCHITECTURE = /\b(?:arm64e?|x86_64|i386|armv7s?|ppc64(?:le)?|ppc)\b/gu

/**
 * Parse architectures named by macOS `file` output.
 * @param fileOutput - one `file -b` result.
 * @returns unique architecture names in output order.
 */
export function parseMachOArchitectures(fileOutput: string): string[] {
  if (!fileOutput.includes('Mach-O')) return []
  return [...new Set(fileOutput.match(MACHO_ARCHITECTURE) ?? [])]
}

/**
 * Reject a Mach-O containing anything other than one arm64 architecture.
 * @param architectures - parsed architecture names.
 * @param path - file path used in the diagnostic.
 * @throws when the Mach-O is not a single arm64 binary.
 */
export function assertArm64Only(architectures: readonly string[], path: string): void {
  if (architectures.length === 0) return
  if (architectures.length !== 1 || architectures[0] !== 'arm64') {
    const kind = architectures.length > 1 ? 'universal' : 'non-arm64'
    throw new Error(`verify-desktop-runtime: ${kind} Mach-O at ${path}: ${architectures.join(', ')}`)
  }
}

/** Remove prebuilt native directories that cannot be loaded by the arm64 macOS runtime. */
export async function pruneNonArm64Prebuilds(runtimeRoot: string): Promise<void> {
  const removed: string[] = []
  for (const directory of await findDirectoriesNamed(resolve(runtimeRoot), 'prebuilds')) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'darwin-arm64') continue
      const path = join(directory, entry.name)
      await rm(path, { recursive: true, force: true })
      removed.push(path)
    }
  }
  if (removed.length > 0) console.log(`verify-desktop-runtime: removed incompatible prebuilds: ${removed.join(', ')}`)
}

/**
 * Verify a deployed dsh runtime is independent from the source checkout.
 * @param runtimeRoot - root of the staged runtime directory.
 * @param checkoutRoot - absolute source checkout path that must not appear in payload files.
 * @returns a promise that resolves when all checks pass.
 * @throws when dependencies, paths, links, or native architectures are invalid.
 */
export async function verifyDesktopRuntime(runtimeRoot: string, checkoutRoot: string): Promise<void> {
  const root = resolve(runtimeRoot)
  const checkout = Buffer.from(resolve(checkoutRoot))
  if (!existsSync(root)) throw new Error(`verify-desktop-runtime: runtime root is missing: ${root}`)
  const entry = join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (existsSync(join(root, 'node_modules')) && !existsSync(entry)) {
    throw new Error(`verify-desktop-runtime: dsh entry is missing: ${entry}`)
  }
  await assertNoSymlinks(root)

  for (const path of await collectFiles(root)) {
    const bytes = await readFile(path)
    if (bytes.includes(checkout)) throw new Error(`verify-desktop-runtime: development path in ${path}`)
    if (!isNativeCandidate(path, bytes)) continue
    const output = await fileDescription(path)
    assertArm64Only(parseMachOArchitectures(output), path)
  }
}

async function collectFiles(directory: string): Promise<string[]> {
  const result: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const metadata = await lstat(path)
    if (metadata.isSymbolicLink()) throw new Error(`verify-desktop-runtime: symbolic link at ${path}`)
    if (metadata.isDirectory()) {
      result.push(...await collectFiles(path))
    } else if (metadata.isFile()) {
      result.push(path)
    }
  }
  return result
}

async function findDirectoriesNamed(directory: string, name: string): Promise<string[]> {
  const result: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const metadata = await lstat(path)
    if (metadata.isSymbolicLink()) throw new Error(`verify-desktop-runtime: symbolic link at ${path}`)
    if (!metadata.isDirectory()) continue
    if (entry.name === name) result.push(path)
    result.push(...await findDirectoriesNamed(path, name))
  }
  return result
}

function isNativeCandidate(path: string, bytes: Buffer): boolean {
  const lower = basename(path).toLowerCase()
  if (lower === 'node' || lower.endsWith('.node')) return true
  // A Mach-O executable can lack a conventional extension; avoid invoking
  // `file` on ordinary text by checking the Mach-O magic bytes first.
  return bytes.subarray(0, 4).equals(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]))
    || bytes.subarray(0, 4).equals(Buffer.from([0xfe, 0xed, 0xfa, 0xcf]))
    || bytes.subarray(0, 4).equals(Buffer.from([0xca, 0xfe, 0xba, 0xbe]))
    || bytes.subarray(0, 4).equals(Buffer.from([0xbe, 0xba, 0xfe, 0xca]))
}

async function fileDescription(path: string): Promise<string> {
  try {
    const result = await execFileAsync('file', ['-b', path], { encoding: 'utf8' })
    return result.stdout
  } catch (error) {
    throw new Error(`verify-desktop-runtime: file inspection failed for ${path}: ${String(error)}`)
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const runtimeRoot = process.argv[2]
  if (runtimeRoot === undefined) throw new Error('verify-desktop-runtime: usage: tsx scripts/verify-desktop-runtime.ts <runtime-root>')
  await verifyDesktopRuntime(runtimeRoot, resolve(import.meta.dirname, '..'))
  console.log(`verify-desktop-runtime: verified ${resolve(runtimeRoot)}`)
}
