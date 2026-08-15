import { join } from 'node:path'

/** Paths to the independent Node executable and the deployed dsh entry. */
export interface DesktopRuntimePaths {
  readonly node: string
  readonly dshBin: string
}

const DSH_ENTRY = join('node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')

/** Resolve runtime files copied under an installed app's Resources directory. */
export function resolveRuntimePaths(resourcesPath: string): DesktopRuntimePaths {
  return {
    node: join(resourcesPath, 'runtime', 'node', 'bin', 'node'),
    dshBin: join(resourcesPath, 'runtime', 'dsh', DSH_ENTRY),
  }
}

/** Resolve runtime files from the repository's controlled desktop build directory. */
export function resolveDevelopmentRuntimePaths(buildPath: string): DesktopRuntimePaths {
  return {
    node: join(buildPath, 'node', 'bin', 'node'),
    dshBin: join(buildPath, 'dsh', DSH_ENTRY),
  }
}

/** Resolve the private Harness home below Electron's per-user application data directory. */
export function resolveDesktopHome(userDataPath: string): string {
  return join(userDataPath, 'dsh')
}
