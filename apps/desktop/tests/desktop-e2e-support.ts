import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { _electron } from '@playwright/test'
import type { Page } from '@playwright/test'

export type PackagedElectronApplication = Awaited<ReturnType<typeof _electron.launch>>

const root = resolve(import.meta.dirname, '../../..')
const appBundlePath = resolve(root, 'apps/desktop/release/mac-arm64/DeepSeek Harness Pro.app')
const appExecutable = join(appBundlePath, 'Contents', 'MacOS', 'DeepSeek Harness Pro')

/** Launch the final arm64 app bundle with an isolated Electron profile and HOME. */
export async function launchPackagedApp(home: string, baseUrl?: string): Promise<PackagedElectronApplication> {
  const env: Record<string, string> = {
    HOME: home,
    DSH_DESKTOP_SHARED_HOME: join(home, 'shared-dsh'),
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    DSH_TELEMETRY_DISABLED: '1',
    SSH_CONNECTION: '127.0.0.1 127.0.0.1 22 50000',
    ELECTRON_ENABLE_LOGGING: '0',
  }
  if (baseUrl !== undefined) env.DEEPSEEK_BASE_URL = baseUrl
  return await _electron.launch({
    executablePath: appExecutable,
    args: [`--user-data-dir=${join(home, 'electron-user-data')}`],
    env,
  })
}

/** Wait for the official WebUI and complete the first-run API-key form when shown. */
export async function preparePackagedPage(page: Page, apiKey: string): Promise<void> {
  await page.waitForSelector('[class*="frame"]', { timeout: 60_000 })
  const welcomeContinue = page.getByRole('button', { name: '继续', exact: true })
  if (await welcomeContinue.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true).catch(() => false)) {
    await welcomeContinue.click({ force: true })
    await welcomeContinue.waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined)
  }
  const keyInput = page.getByRole('textbox', { name: 'API 密钥', exact: true })
  await keyInput.waitFor({ timeout: 10_000 }).catch(() => undefined)
  if (await keyInput.count() > 0 && await keyInput.isVisible()) {
    await keyInput.fill(apiKey)
    await page.getByRole('button', { name: '保存并继续', exact: true }).click()
    await keyInput.waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined)
  }
}

/** Connect a real temporary workspace through the shipped in-page directory picker. */
export async function connectPackagedWorkspace(page: Page, home: string): Promise<string> {
  const workspace = join(home, 'workspace')
  await mkdir(workspace, { recursive: true })
  await page.getByRole('textbox', { name: '选择工作区' }).click()
  const dialog = page.getByRole('dialog', { name: '选择工作区目录' })
  await dialog.getByRole('heading', { name: '选择工作区目录' }).waitFor({ timeout: 10_000 })
  await dialog.getByRole('button', { name: '编辑路径' }).click()
  const pathInput = dialog.getByRole('textbox', { name: '编辑路径' })
  await pathInput.fill(workspace)
  await pathInput.press('Enter')
  await dialog.getByRole('button', { name: '打开' }).click()
  await page.locator('textarea:enabled:not([readonly])').first().waitFor({ timeout: 30_000 })
  return workspace
}
