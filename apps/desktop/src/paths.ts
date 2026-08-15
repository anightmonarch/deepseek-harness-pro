import { isAbsolute, join, resolve } from 'node:path'

/** Paths to the independent Node executable and the deployed dsh entry. */
export interface DesktopRuntimePaths {
  readonly node: string
  readonly dshBin: string
  readonly patchFile: string
}

export interface DesktopDataPaths {
  readonly privateHome: string
  readonly sharedHome: string
  readonly settingsFile: string
  readonly credentialsFile: string
  readonly sessionsDir: string
  readonly patchFile: string
}

const DSH_ENTRY = join('node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')

/** Resolve runtime files copied under an installed app's Resources directory. */
export function resolveRuntimePaths(resourcesPath: string): DesktopRuntimePaths {
  return {
    node: join(resourcesPath, 'runtime', 'node', 'bin', 'node'),
    dshBin: join(resourcesPath, 'runtime', 'dsh', DSH_ENTRY),
    patchFile: join(resourcesPath, 'runtime', 'dsh', 'shared-data.cordis.patch.yml'),
  }
}

/** Resolve runtime files from the repository's controlled desktop build directory. */
export function resolveDevelopmentRuntimePaths(buildPath: string): DesktopRuntimePaths {
  return {
    node: join(buildPath, 'node', 'bin', 'node'),
    dshBin: join(buildPath, 'dsh', DSH_ENTRY),
    patchFile: join(buildPath, 'dsh', 'shared-data.cordis.patch.yml'),
  }
}

/** Resolve the private Harness home below Electron's per-user application data directory. */
export function resolveDesktopHome(userDataPath: string): string {
  return join(userDataPath, 'dsh')
}

/** Resolve isolated desktop state and the shared Web-compatible data paths. */
export function resolveDesktopDataPaths(osHome: string, userDataPath: string, sharedHome = join(osHome, '.dsh')): DesktopDataPaths {
  if (!isAbsolute(sharedHome)) throw new Error('desktop shared home must be absolute')
  const privateHome = resolveDesktopHome(userDataPath)
  const normalizedSharedHome = resolve(sharedHome)
  return {
    privateHome,
    sharedHome: normalizedSharedHome,
    settingsFile: join(normalizedSharedHome, 'settings.yaml'),
    credentialsFile: join(normalizedSharedHome, '.credentials.yaml'),
    sessionsDir: join(normalizedSharedHome, 'sessions'),
    patchFile: join(privateHome, 'shared-data.cordis.patch.yml'),
  }
}
