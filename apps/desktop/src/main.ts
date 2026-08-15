import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

import { app, BrowserWindow, clipboard, session, shell } from 'electron'

import { createDesktopLog } from './desktop-log.ts'
import { createDesktopController } from './controller.ts'
import { createHarnessProcess } from './harness-process.ts'
import { resolveDesktopDataPaths, resolveDevelopmentRuntimePaths, resolveRuntimePaths } from './paths.ts'
import { classifyNavigation, secureWebPreferences } from './window-policy.ts'
import type { DesktopFailure } from './failure.ts'

const moduleDirectory = dirname(fileURLToPath(import.meta.url))
let controller: ReturnType<typeof createDesktopController> | undefined
let quitting = false

/** Start the Electron shell and forward app lifecycle events to the controller. */
async function main(): Promise<void> {
  await app.whenReady()
  const userData = app.getPath('userData')
  const data = resolveDesktopDataPaths(app.getPath('home'), userData, process.env.DSH_DESKTOP_SHARED_HOME)
  await mkdir(data.privateHome, { recursive: true, mode: 0o700 })
  await mkdir(data.sharedHome, { recursive: true, mode: 0o700 })
  const log = createDesktopLog({ directory: join(data.privateHome, 'logs') })
  const runtime = app.isPackaged
    ? resolveRuntimePaths(process.resourcesPath)
    : resolveDevelopmentRuntimePaths(resolve(moduleDirectory, '../../..', '.desktop-build'))

  controller = createDesktopController({
    runtime,
    onFailure: (failure) => {
      void recordFailure(log, failure)
      if (failure.code === 'DSH_EXITED') void showFailure(failure, data.privateHome)
    },
    createHarness: () => createHarnessProcess({
      runtime,
      cwd: data.privateHome,
      dshHome: data.privateHome,
      patchFile: runtime.patchFile,
      sharedHome: data.sharedHome,
      settingsFile: data.settingsFile,
      credentialsFile: data.credentialsFile,
      sessionsDir: data.sessionsDir,
      env: { HOME: userData },
    }),
    createWindow: () => createWebWindow(),
    appExit: () => { app.exit(0) },
  })

  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => { callback(false) })
  try {
    await controller.start()
  } catch (error) {
    const failure = controller.failure
    if (failure !== undefined) await showFailure(failure, data.privateHome)
    else throw error
  }
}

function createWebWindow(): { loadURL(url: string): Promise<void>; show(): void } {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    show: false,
    webPreferences: secureWebPreferences(),
  })
  let origin = ''
  window.webContents.setWindowOpenHandler(({ url }) => {
    const decision = classifyNavigation(url, origin, true)
    if (decision.kind === 'external') void shell.openExternal(decision.url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    const decision = classifyNavigation(url, origin, true)
    if (decision.kind === 'allow') return
    event.preventDefault()
    if (decision.kind === 'external') void shell.openExternal(decision.url)
  })
  return {
    async loadURL(url: string): Promise<void> {
      origin = url
      await window.loadURL(url)
    },
    show(): void { window.show() },
  }
}

async function showFailure(failure: DesktopFailure, dshHome: string): Promise<void> {
  const failureWindow = new BrowserWindow({
    width: 760,
    height: 520,
    webPreferences: secureWebPreferences(),
  })
  const page = app.isPackaged
    ? resolve(process.resourcesPath, 'ui', 'failure.html')
    : resolve(moduleDirectory, '../build/failure.html')
  if (!existsSync(page)) throw new Error(`desktop failure page is missing: ${page}`)
  failureWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('dsh-error://')) {
      event.preventDefault()
      return
    }
    event.preventDefault()
    const action = new URL(url).hostname
    if (action === 'retry') {
      failureWindow.close()
      void controller?.retry().catch((error: unknown) => {
        const nextFailure = controller?.failure
        if (nextFailure !== undefined) void showFailure(nextFailure, dshHome)
        else console.error(`desktop retry: ${error instanceof Error ? error.message : String(error)}`)
      })
    } else if (action === 'copy') {
      clipboard.writeText(`${failure.code}\n${failure.detail}`)
    } else if (action === 'logs') {
      void shell.openPath(join(dshHome, 'logs'))
    } else if (action === 'quit') {
      void controller?.quit().catch(() => { app.exit(1) })
    }
  })
  await failureWindow.loadFile(page, { query: { code: failure.code } })
}

async function recordFailure(log: ReturnType<typeof createDesktopLog>, failure: DesktopFailure): Promise<void> {
  await log.write(`${failure.code}\n${failure.detail}`)
}

app.on('before-quit', (event) => {
  if (quitting || controller === undefined) return
  event.preventDefault()
  quitting = true
  void controller.quit().catch(() => { app.exit(1) })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

void main().catch((error: unknown) => {
  console.error(`desktop: ${error instanceof Error ? error.message : String(error)}`)
  app.exit(1)
})
