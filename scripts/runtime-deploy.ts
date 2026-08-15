import { spawn } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { cp, lstat, mkdir, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'

/** Options used to stage one pnpm workspace runtime without workspace links. */
export interface RuntimeDeployOptions {
  /** Absolute repository root used as the deploy command working directory. */
  readonly repoRoot: string
  /** Workspace package name passed to `pnpm --filter`. */
  readonly deployRootPackage: string
  /** Absolute directory that receives the deployed runtime. */
  readonly target: string
  /** Absolute output roots under which clearing is permitted. */
  readonly allowedOutputRoots: readonly string[]
  /** Existing node_modules tree used to restore legacy-hoisted direct packages. */
  readonly legacyHoistSource?: string
  /** Print the operations without changing the filesystem or running pnpm. */
  readonly dryRun?: boolean
}

/**
 * Verify that a generated-output path is safe to clear.
 * @param repoRoot - repository root that must never be cleared.
 * @param target - generated output path to validate.
 * @param allowed - permitted output roots.
 * @throws when the target is the repository root, outside an allowed root, or reached through a symlink.
 */
export function assertGeneratedOutputPath(repoRoot: string, target: string, allowed: readonly string[]): void {
  const repository = resolve(repoRoot)
  const output = resolve(target)
  if (output === repository) throw new Error(`runtime-deploy: refusing to clear repository root ${output}`)
  const allowedRoots = allowed.map(root => resolve(root))
  if (!allowedRoots.some(root => output === root || output.startsWith(root + sep))) {
    throw new Error(`runtime-deploy: ${output} is not an allowed output under ${allowedRoots.join(', ')}`)
  }

  let current = output
  while (current !== repository && current.startsWith(repository + sep)) {
    try {
      if (lstatSync(current).isSymbolicLink()) {
        throw new Error(`runtime-deploy: refusing to clear symlink path ${current}`)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw error
    }
    current = dirname(current)
  }
}

/**
 * Deploy a workspace package and materialize the resulting production tree.
 * @param options - repository, package, output and deploy behavior options.
 * @returns a promise that settles after the tree has no symbolic links.
 */
export async function deployWorkspaceRuntime(options: RuntimeDeployOptions): Promise<void> {
  const repository = resolve(options.repoRoot)
  const target = resolve(options.target)
  assertGeneratedOutputPath(repository, target, options.allowedOutputRoots)
  const args = [
    '--filter',
    options.deployRootPackage,
    'deploy',
    '--legacy',
    '--prod',
    '--config.node-linker=hoisted',
    '--config.auto-install-peers=false',
    '--config.link-workspace-packages=true',
    target,
  ]
  if (options.dryRun) {
    console.log(`runtime-deploy: [dry-run] rm -rf ${target}`)
    console.log(`runtime-deploy: [dry-run] pnpm ${args.join(' ')}`)
    return
  }

  await rm(target, { recursive: true, force: true })
  await runPnpm(repository, args)
  await restoreLegacyHoists(
    target,
    resolve(options.legacyHoistSource ?? join(repository, 'node_modules')),
  )
  await materializeRuntimeLinks(join(target, 'node_modules'))
  await assertNoSymlinks(target)
}

/**
 * Replace deploy-time package links with files and remove generated `.bin` links.
 * @param nodeModules - node_modules directory inside a staged runtime.
 * @returns a promise that settles after all links are materialized.
 */
export async function materializeRuntimeLinks(nodeModules: string): Promise<void> {
  let link = await findSymlink(nodeModules)
  while (link !== undefined) {
    const segments = relative(nodeModules, link).split(sep)
    const binIndex = segments.lastIndexOf('.bin')
    if (binIndex >= 0) {
      await rm(join(nodeModules, ...segments.slice(0, binIndex + 1)), { recursive: true, force: true })
      link = await findSymlink(nodeModules)
      continue
    }

    const source = await realpath(link)
    const nestedNodeModules = join(source, 'node_modules')
    await rm(link, { recursive: true, force: true })
    await cp(source, link, {
      recursive: true,
      dereference: true,
      filter: path => path !== nestedNodeModules && !path.startsWith(nestedNodeModules + sep),
    })
    link = await findSymlink(nodeModules)
  }
}

/**
 * Reject any symbolic link below a generated runtime directory.
 * @param directory - generated directory to inspect recursively.
 * @returns a promise that resolves when no symbolic link exists.
 */
export async function assertNoSymlinks(directory: string): Promise<void> {
  const link = await findSymlink(directory)
  if (link !== undefined) throw new Error(`runtime-deploy: symbolic link remains at ${link}`)
}

/**
 * Restore direct workspace dependencies omitted by legacy pnpm deploy.
 * @param staging - deployed runtime root.
 * @param sourceNodeModules - installed workspace node_modules used as the copy source.
 * @returns a promise that resolves after all declared direct dependencies exist.
 */
export async function restoreLegacyHoists(staging: string, sourceNodeModules: string): Promise<void> {
  const manifestPath = join(staging, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    dependencies?: Record<string, string>
  }
  const restored: string[] = []
  for (const dependency of Object.keys(manifest.dependencies ?? {}).sort()) {
    const destination = join(staging, 'node_modules', dependency)
    if (existsSync(destination)) continue
    const source = join(sourceNodeModules, dependency)
    if (!existsSync(source)) {
      throw new Error(`runtime-deploy: deployed dependency ${dependency} is absent from both ${destination} and ${source}`)
    }
    await mkdir(dirname(destination), { recursive: true })
    const nestedNodeModules = join(source, 'node_modules')
    await cp(source, destination, {
      recursive: true,
      dereference: true,
      filter: path => path !== nestedNodeModules && !path.startsWith(nestedNodeModules + sep),
    })
    restored.push(dependency)
  }
  const missing = Object.keys(manifest.dependencies ?? {})
    .filter(dependency => !existsSync(join(staging, 'node_modules', dependency)))
  if (missing.length > 0) throw new Error(`runtime-deploy: staged dependencies remain missing: ${missing.join(', ')}`)
  if (restored.length > 0) console.log(`runtime-deploy: restored legacy deploy hoists: ${restored.join(', ')}`)
}

async function findSymlink(directory: string): Promise<string | undefined> {
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(directory, entry.name)
    const metadata = await lstat(path)
    if (metadata.isSymbolicLink()) return path
    if (!metadata.isDirectory()) continue
    const nested = await findSymlink(path)
    if (nested !== undefined) return nested
  }
  return undefined
}

async function runPnpm(cwd: string, args: readonly string[]): Promise<void> {
  const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, [...args], {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, CI: 'true' },
    })
    child.once('error', (error) => { reject(new Error(`runtime-deploy: pnpm failed to spawn: ${error.message}`)) })
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise()
        return
      }
      reject(new Error(`runtime-deploy: pnpm deploy failed (${code === null ? `signal ${signal ?? 'unknown'}` : `exit code ${code}`})`))
    })
  })
}
