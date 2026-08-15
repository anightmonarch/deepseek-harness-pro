import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'

/** Immutable facts recorded beside one desktop DMG. */
export interface ProvenanceFacts {
  readonly productCommit: string
  readonly upstreamCommit: string
  readonly desktopVersion: string
  readonly dshVersion: string
  readonly nodeVersion: string
  readonly electronVersion: string
  readonly electronBuilderVersion: string
  readonly platform: 'macos'
  readonly arch: 'arm64'
  readonly builtAt: string
  readonly dmgSha256: string
}

const root = resolve(import.meta.dirname, '..')
const buildRoot = resolve(root, '.desktop-build')
const releaseRoot = resolveReleaseOutput(root, 'apps/desktop/release')

/** Resolve a release output only inside the two approved generated roots. */
export function resolveReleaseOutput(repoRoot: string, candidate: string): string {
  const repository = resolve(repoRoot)
  const target = resolve(repository, candidate)
  const allowed = [resolve(repository, '.desktop-build'), resolve(repository, 'apps/desktop/release')]
  if (!allowed.some(directory => target === directory || target.startsWith(`${directory}${sep}`))) {
    throw new Error(`build-desktop-release: refusing output outside controlled output: ${target}`)
  }
  return target
}

/** Render a stable JSON-compatible provenance object. */
export function renderProvenance(facts: ProvenanceFacts): { readonly schemaVersion: 1 } & ProvenanceFacts {
  return { schemaVersion: 1, ...facts }
}

async function main(): Promise<void> {
  await rm(buildRoot, { recursive: true, force: true })
  await rm(releaseRoot, { recursive: true, force: true })

  await run(root, 'official source build', 'pnpm', ['run', 'build'])
  await run(root, 'desktop runtime build', 'pnpm', ['run', 'build-desktop-runtime'])
  await run(root, 'desktop license collection', 'pnpm', ['run', 'collect-desktop-licenses'])
  await run(resolve(root, 'apps/desktop'), 'desktop main build', 'pnpm', ['run', 'build'])
  await run(resolve(root, 'apps/desktop'), 'electron-builder macOS arm64 DMG', 'pnpm', [
    'exec',
    'electron-builder',
    '--mac',
    'dmg',
    '--arm64',
    '--publish',
    'never',
  ])

  const dmgPath = await findDmg(releaseRoot)
  const facts = renderProvenance({
    productCommit: await git('rev-parse', 'HEAD'),
    upstreamCommit: await git('rev-parse', 'upstream/master'),
    desktopVersion: await packageVersion('apps/desktop/package.json'),
    dshVersion: await packageVersion('apps/cli/package.json'),
    nodeVersion: '24.19.0',
    electronVersion: await packageDependencyVersion('electron'),
    electronBuilderVersion: await packageDependencyVersion('electron-builder'),
    platform: 'macos',
    arch: 'arm64',
    builtAt: new Date().toISOString(),
    dmgSha256: await sha256(dmgPath),
  })
  await writeFile(join(releaseRoot, 'provenance.json'), `${JSON.stringify(facts, null, 2)}\n`)
  await writeFile(`${dmgPath}.sha256`, `${facts.dmgSha256}  ${relative(releaseRoot, dmgPath)}\n`)

  await run(root, 'desktop artifact verification', 'pnpm', ['run', 'desktop:verify:artifact'])
  console.log(`build-desktop-release: verified ${dmgPath}`)
}

async function findDmg(directory: string): Promise<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      const nested = await findDmg(path)
      if (nested !== '') return nested
    } else if (entry.isFile() && entry.name.endsWith('.dmg')) {
      return path
    }
  }
  throw new Error(`build-desktop-release: no DMG found in ${directory}`)
}

async function packageVersion(path: string): Promise<string> {
  const manifest = JSON.parse(await readFile(resolve(root, path), 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string') throw new Error(`build-desktop-release: missing version in ${path}`)
  return manifest.version
}

async function packageDependencyVersion(name: string): Promise<string> {
  const manifest = JSON.parse(await readFile(resolve(root, 'apps/desktop/package.json'), 'utf8')) as {
    devDependencies?: Record<string, unknown>
  }
  const version = manifest.devDependencies?.[name]
  if (typeof version !== 'string') throw new Error(`build-desktop-release: missing ${name} version`)
  return version
}

async function sha256(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}

async function git(...args: string[]): Promise<string> {
  return await capture(root, 'git', args)
}

async function capture(cwd: string, command: string, args: readonly string[]): Promise<string> {
  return await new Promise<string>((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Uint8Array[] = []
    const stderr: Uint8Array[] = []
    child.stdout.on('data', (chunk) => { stdout.push(Buffer.from(chunk)) })
    child.stderr.on('data', (chunk) => { stderr.push(Buffer.from(chunk)) })
    child.once('error', (error) => { reject(error) })
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise(Buffer.concat(stdout).toString('utf8').trim())
      } else {
        reject(new Error(`${command} ${args.join(' ')} failed (${code === null ? `signal ${signal ?? 'unknown'}` : `exit code ${code}`}): ${Buffer.concat(stderr).toString('utf8').trim()}`))
      }
    })
  })
}

async function run(cwd: string, label: string, command: string, args: readonly string[]): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd, stdio: 'inherit', env: { ...process.env, CI: 'true' } })
    child.once('error', (error) => { reject(new Error(`build-desktop-release: ${label} failed to spawn: ${error.message}`)) })
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise()
        return
      }
      reject(new Error(`build-desktop-release: ${label} failed (${code === null ? `signal ${signal ?? 'unknown'}` : `exit code ${code}`})`))
    })
  })
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main()
}
