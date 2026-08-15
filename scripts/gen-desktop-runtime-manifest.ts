import { globSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { computeWorkspaceRuntimeClosure, type WorkspaceManifest } from './desktop-runtime-manifest.ts'

const root = resolve(import.meta.dirname, '..')
const entryPackage = '@deepseek-ai/dsh'
const runtimePackage = '@deepseek-ai/dsh-desktop-runtime'
const outputPath = resolve(root, 'apps/desktop-runtime/package.json')

interface RuntimePackageManifest {
  readonly name: string
  readonly version: string
  readonly license: 'MIT'
  readonly private: true
  readonly type: 'module'
  readonly dependencies: Readonly<Record<string, 'workspace:^'>>
}

/** Load all package manifests that can participate in the pnpm workspace graph. */
async function loadWorkspaceManifests(): Promise<Map<string, WorkspaceManifest>> {
  const paths = globSync([
    'vendor/*/package.json',
    'packages/*/*/package.json',
    'apps/*/package.json',
    'native/landlock-run/package.json',
    'native/landlock-run/packages/*/package.json',
  ], { cwd: root }).sort()
  const workspace = new Map<string, WorkspaceManifest>()
  for (const path of paths) {
    const manifest = JSON.parse(await readFile(resolve(root, path), 'utf8')) as WorkspaceManifest
    if (manifest.name !== undefined) workspace.set(manifest.name, manifest)
  }
  return workspace
}

/** Render the generated desktop deploy root manifest. */
function renderRuntimeManifest(closure: readonly string[], version: string): string {
  const dependencies = Object.fromEntries(
    closure
      .filter(name => name !== runtimePackage)
      .map(name => [name, 'workspace:^' as const]),
  )
  const manifest: RuntimePackageManifest = {
    name: runtimePackage,
    version,
    license: 'MIT',
    private: true,
    type: 'module',
    dependencies,
  }
  return `${JSON.stringify(manifest, null, 2)}\n`
}

async function main(): Promise<void> {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { check: { type: 'boolean', default: false } } })
  const workspace = await loadWorkspaceManifests()
  const dsh = workspace.get(entryPackage)
  const version = typeof dsh?.version === 'string' ? dsh.version : '0.0.0'
  const closure = computeWorkspaceRuntimeClosure(entryPackage, workspace)
  const rendered = renderRuntimeManifest(closure, version)

  if (values.check) {
    const existing = await readFile(outputPath, 'utf8').catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    })
    if (existing !== rendered) {
      throw new Error(`gen-desktop-runtime-manifest: ${outputPath} is stale; run pnpm run gen-desktop-runtime-manifest`)
    }
    console.log(`gen-desktop-runtime-manifest: ${closure.length} packages are current`)
    return
  }

  await writeFile(resolve(dirname(outputPath), 'package.json'), rendered)
  console.log(`gen-desktop-runtime-manifest: wrote ${outputPath} with ${closure.length} packages`)
}

await main()
