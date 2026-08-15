import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Inputs and controlled output for the desktop license collector. */
export interface DesktopLicenseOptions {
  readonly repoRoot: string
  readonly dshNodeModules: string
  readonly nodeRoot: string
  readonly outputRoot: string
  readonly electronRoot?: string
}

/** A package entry persisted in the desktop license index. */
export interface DesktopLicensePackage {
  readonly name: string
  readonly version: string
  readonly license: string
  readonly files: readonly string[]
}

/** The deterministic index written next to the bundled license files. */
export interface DesktopLicenseIndex {
  readonly schemaVersion: 1
  readonly packages: readonly DesktopLicensePackage[]
  readonly node: { readonly files: readonly string[] }
  readonly project: { readonly files: readonly string[] }
  readonly electron?: { readonly files: readonly string[] }
}

interface PackageManifest {
  readonly name?: unknown
  readonly version?: unknown
  readonly license?: unknown
  readonly repository?: unknown
}

interface InstalledPackage {
  readonly directory: string
  readonly manifest: PackageManifest
}

const LICENSE_PREFIXES = ['LICENSE', 'LICENCE', 'COPYING', 'NOTICE'] as const

/** Encode an npm package/version pair without allowing path traversal. */
export function licenseDestination(name: string, version: string): string {
  if (!/^(@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/iu.test(name)) {
    throw new Error(`invalid npm package name: ${name}`)
  }
  if (!/^[a-z0-9][a-z0-9+._-]*$/iu.test(version)) {
    throw new Error(`invalid package version: ${version}`)
  }
  return `${encodeURIComponent(name)}@${encodeURIComponent(version)}`
}

/** Collect and copy every license needed by the actual desktop runtime. */
export async function collectDesktopLicenses(options: DesktopLicenseOptions): Promise<DesktopLicenseIndex> {
  const outputRoot = resolve(options.outputRoot)
  await rm(outputRoot, { recursive: true, force: true })
  await mkdir(join(outputRoot, 'npm'), { recursive: true })

  const packages = await discoverInstalledPackages(resolve(options.dshNodeModules))
  const seen = new Map<string, PackageManifest>()
  const records: DesktopLicensePackage[] = []
  for (const installed of packages.sort((left, right) => left.manifestName.localeCompare(right.manifestName))) {
    const { manifest } = installed
    const name = requiredString(manifest.name, 'name', installed.directory)
    const version = requiredString(manifest.version, 'version', installed.directory)
    const license = requiredString(manifest.license, 'license', installed.directory)
    const key = `${name}@${version}`
    const previous = seen.get(key)
    if (previous !== undefined) {
      const sameSource = repositoryUrl(previous) !== undefined
        && repositoryUrl(previous) === repositoryUrl(manifest)
        && previous.license === manifest.license
      if (!sameSource) throw new Error(`duplicate package in desktop runtime: ${key}`)
      continue
    }
    seen.set(key, manifest)

    const directory = join(outputRoot, 'npm', licenseDestination(name, version))
    await mkdir(directory, { recursive: true })
    const sourceFiles = await findLicenseFiles(installed.directory)
    const internal = repositoryDirectory(manifest)?.startsWith('vendor/') === true
    const copiedFiles = internal
      ? await copyVendorLicense(options.repoRoot, repositoryDirectory(manifest), directory)
      : isWorkspacePackage(manifest)
        ? await copyProjectLicense(options.repoRoot, directory)
        : await copyExternalLicenses(installed, packages, options.repoRoot, sourceFiles, directory, key)
    records.push({ name, version, license, files: copiedFiles })
  }

  const projectDirectory = join(outputRoot, 'project')
  await mkdir(projectDirectory, { recursive: true })
  await cp(join(options.repoRoot, 'LICENSE'), join(projectDirectory, 'LICENSE'))
  await cp(join(options.repoRoot, 'THIRD_PARTY_NOTICES.md'), join(projectDirectory, 'THIRD_PARTY_NOTICES.md'))

  const nodeDirectory = join(outputRoot, 'node')
  await mkdir(nodeDirectory, { recursive: true })
  await cp(join(options.nodeRoot, 'LICENSE'), join(nodeDirectory, 'LICENSE'))

  const electronFiles: string[] = []
  if (options.electronRoot !== undefined) {
    const electronDirectory = join(outputRoot, 'electron')
    await mkdir(electronDirectory, { recursive: true })
    await cp(join(options.electronRoot, 'LICENSE'), join(electronDirectory, 'LICENSE'))
    await cp(join(options.electronRoot, 'LICENSES.chromium.html'), join(electronDirectory, 'LICENSES.chromium.html'))
    electronFiles.push('electron/LICENSE', 'electron/LICENSES.chromium.html')
  }

  const index: DesktopLicenseIndex = {
    schemaVersion: 1,
    packages: records,
    node: { files: ['node/LICENSE'] },
    project: { files: ['project/LICENSE', 'project/THIRD_PARTY_NOTICES.md'] },
    ...(electronFiles.length > 0 ? { electron: { files: electronFiles } } : {}),
  }
  await writeFile(join(outputRoot, 'licenses.json'), `${JSON.stringify(index, null, 2)}\n`)
  return index
}

async function discoverInstalledPackages(nodeModules: string): Promise<Array<InstalledPackage & { manifestName: string }>> {
  const result: Array<InstalledPackage & { manifestName: string }> = []
  await visitNodeModules(nodeModules, result)
  return result
}

/** Return the unique package identities present in one deployed node_modules tree. */
export async function discoverDesktopPackageKeys(nodeModules: string): Promise<string[]> {
  const packages = await discoverInstalledPackages(resolve(nodeModules))
  return [...new Set(packages.map((packageInfo) => {
    const name = requiredString(packageInfo.manifest.name, 'name', packageInfo.directory)
    const version = requiredString(packageInfo.manifest.version, 'version', packageInfo.directory)
    return `${name}@${version}`
  }))].sort()
}

async function visitNodeModules(
  nodeModules: string,
  result: Array<InstalledPackage & { manifestName: string }>,
): Promise<void> {
  let entries
  try {
    entries = await readdir(nodeModules, { withFileTypes: true })
  } catch (error) {
    if (isNotFound(error)) return
    throw error
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === '.bin') continue
    if (entry.name.startsWith('@')) {
      await visitScope(join(nodeModules, entry.name), result)
      continue
    }
    await visitPackage(join(nodeModules, entry.name), result)
  }
}

async function visitScope(scopeDirectory: string, result: Array<InstalledPackage & { manifestName: string }>): Promise<void> {
  let entries
  try {
    entries = await readdir(scopeDirectory, { withFileTypes: true })
  } catch (error) {
    if (isNotFound(error)) return
    throw error
  }
  for (const entry of entries) {
    if (entry.isDirectory()) await visitPackage(join(scopeDirectory, entry.name), result)
  }
}

async function visitPackage(
  directory: string,
  result: Array<InstalledPackage & { manifestName: string }>,
): Promise<void> {
  const manifestPath = join(directory, 'package.json')
  let manifest: PackageManifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as PackageManifest
  } catch (error) {
    if (isNotFound(error)) return
    throw new Error(`cannot read package manifest ${manifestPath}: ${String(error)}`)
  }
  const name = requiredString(manifest.name, 'name', directory)
  result.push({ directory, manifest, manifestName: name })
  await visitNodeModules(join(directory, 'node_modules'), result)
}

async function findLicenseFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  return entries
    .filter(entry => entry.isFile() && LICENSE_PREFIXES.some(prefix => entry.name.toUpperCase().startsWith(prefix)))
    .map(entry => entry.name)
    .sort()
}

async function copyExternalLicenses(
  installed: InstalledPackage,
  allPackages: readonly InstalledPackage[],
  repoRoot: string,
  sourceFiles: readonly string[],
  destination: string,
  key: string,
): Promise<string[]> {
  if (sourceFiles.length > 0) {
    for (const file of sourceFiles) await cp(join(installed.directory, file), join(destination, file))
    return [...sourceFiles]
  }

  const repository = repositoryUrl(installed.manifest)
  if (repository !== undefined) {
    const sibling = allPackages.find(candidate => candidate !== installed
      && repositoryUrl(candidate.manifest) === repository
      && candidate.manifest.license === installed.manifest.license)
    if (sibling !== undefined) {
      const siblingFiles = await findLicenseFiles(sibling.directory)
      if (siblingFiles.length > 0) {
        for (const file of siblingFiles) await cp(join(sibling.directory, file), join(destination, file))
        return [...siblingFiles]
      }
    }
  }

  const readme = join(installed.directory, 'README.md')
  if (await containsCompleteLicenseText(readme)) {
    await cp(readme, join(destination, 'README.md'))
    return ['README.md']
  }

  if (installed.manifest.name === '@img/sharp-libvips-darwin-arm64') {
    const license = join(repoRoot, 'apps', 'desktop', 'build', 'license-sources', 'LGPL-3.0-or-later.txt')
    await cp(license, join(destination, 'LGPL-3.0-or-later.txt'))
    await cp(readme, join(destination, 'README.md'))
    return ['LGPL-3.0-or-later.txt', 'README.md']
  }

  throw new Error(`missing license file for external package: ${key}`)
}

async function copyProjectLicense(repoRoot: string, destination: string): Promise<string[]> {
  await cp(join(repoRoot, 'LICENSE'), join(destination, 'LICENSE'))
  return ['LICENSE']
}

async function copyVendorLicense(repoRoot: string, directoryName: string | undefined, destination: string): Promise<string[]> {
  if (directoryName === undefined) throw new Error('vendor package is missing repository directory')
  const source = resolve(repoRoot, directoryName, 'LICENSE')
  const target = join(destination, 'LICENSE')
  await cp(source, target)
  return ['LICENSE']
}

function isWorkspacePackage(manifest: PackageManifest): boolean {
  const directory = repositoryDirectory(manifest)
  return directory?.startsWith('packages/') === true
    || directory?.startsWith('apps/') === true
    || directory?.startsWith('native/') === true
}

function repositoryDirectory(manifest: PackageManifest): string | undefined {
  if (typeof manifest.repository === 'object' && manifest.repository !== null && 'directory' in manifest.repository) {
    const directory = (manifest.repository as { directory?: unknown }).directory
    return typeof directory === 'string' ? directory : undefined
  }
  return undefined
}

function repositoryUrl(manifest: PackageManifest): string | undefined {
  if (typeof manifest.repository === 'string') return manifest.repository
  if (typeof manifest.repository === 'object' && manifest.repository !== null && 'url' in manifest.repository) {
    const url = (manifest.repository as { url?: unknown }).url
    return typeof url === 'string' ? url.replace(/^git\+/, '').replace(/\.git$/u, '') : undefined
  }
  return undefined
}

async function containsCompleteLicenseText(path: string): Promise<boolean> {
  try {
    const content = await readFile(path, 'utf8')
    return /license/iu.test(content) && /permission is hereby granted|gnu (?:lesser )?general public license/iu.test(content)
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}

function requiredString(value: unknown, field: string, directory: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`package ${directory} is missing ${field}`)
  return value
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

if (process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
  await collectDesktopLicenses({
    repoRoot,
    dshNodeModules: join(repoRoot, '.desktop-build', 'dsh', 'node_modules'),
    nodeRoot: join(repoRoot, '.desktop-build', 'node'),
    outputRoot: join(repoRoot, '.desktop-build', 'licenses'),
    electronRoot: join(repoRoot, 'apps', 'desktop', 'node_modules', 'electron', 'dist'),
  })
}
