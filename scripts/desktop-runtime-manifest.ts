/** A package manifest subset used to compute the desktop workspace closure. */
export interface WorkspaceManifest {
  /** Package name, when the manifest is a workspace package. */
  readonly name?: string
  /** Package version used by generated deploy-root metadata. */
  readonly version?: string
  /** Runtime dependencies declared by the package. */
  readonly dependencies?: Readonly<Record<string, string>>
  /** Runtime dependencies that may be absent on a platform. */
  readonly optionalDependencies?: Readonly<Record<string, string>>
  /** Peer dependencies required by the package. */
  readonly peerDependencies?: Readonly<Record<string, string>>
  /** Optionality metadata for peer dependencies. */
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>
}

/**
 * Compute the sorted workspace package closure required by one entry package.
 * @param entry - workspace package name used as the runtime entry.
 * @param workspace - all workspace manifests keyed by package name.
 * @returns package names in deterministic lexicographic order.
 * @throws when the entry or a required workspace dependency is missing.
 */
export function computeWorkspaceRuntimeClosure(
  entry: string,
  workspace: ReadonlyMap<string, WorkspaceManifest>,
): string[] {
  if (!workspace.has(entry)) throw new Error(`desktop-runtime-manifest: entry package ${entry} is missing`)

  const visited = new Set<string>()

  const visit = (packageName: string, chain: readonly string[]): void => {
    if (visited.has(packageName)) return
    const manifest = workspace.get(packageName)
    if (manifest === undefined) {
      throw new Error(`desktop-runtime-manifest: required workspace package missing: ${chain.join(' -> ')}`)
    }
    visited.add(packageName)

    const requiredDependencies = {
      ...manifest.dependencies,
    }
    for (const dependency of Object.keys(requiredDependencies).sort()) {
      const range = requiredDependencies[dependency]
      if (range === undefined) continue
      if (workspace.has(dependency)) {
        visit(dependency, [...chain, dependency])
        continue
      }
      if (isWorkspaceRange(range)) {
        throw new Error(`desktop-runtime-manifest: required workspace package missing: ${[...chain, dependency].join(' -> ')}`)
      }
    }

    const optionalDependencies = manifest.optionalDependencies ?? {}
    for (const dependency of Object.keys(optionalDependencies).sort()) {
      if (workspace.has(dependency)) visit(dependency, [...chain, dependency])
    }

    const peers = manifest.peerDependencies ?? {}
    const peerMeta = manifest.peerDependenciesMeta ?? {}
    for (const peer of Object.keys(peers).sort()) {
      if (peerMeta[peer]?.optional === true) continue
      const range = peers[peer]
      if (workspace.has(peer)) {
        visit(peer, [...chain, peer])
        continue
      }
      if (range !== undefined && isWorkspaceRange(range)) {
        throw new Error(`desktop-runtime-manifest: required workspace package missing: ${[...chain, peer].join(' -> ')}`)
      }
    }
  }

  visit(entry, [entry])
  return [...visited].sort()
}

function isWorkspaceRange(range: string): boolean {
  return range.startsWith('workspace:')
}
