import { createServer, type Server } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { _electron as electron } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../..')
const appBundlePath = resolve(root, 'apps/desktop/release/mac-arm64/DeepSeek Harness Pro.app')
const appExecutable = join(appBundlePath, 'Contents', 'MacOS', 'DeepSeek Harness Pro')
const apiKey = 'desktop-e2e-key'
const marker = 'DESKTOP_E2E_DONE'

describe('打包桌面 App 用户旅程', () => {
  let server: Server
  let baseUrl: string
  let home: string
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined
  const requests: Array<{ authorization: string | undefined; body: string }> = []

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-desktop-e2e-'))
    server = createServer((request, response) => {
      let body = ''
      request.setEncoding('utf8')
      request.on('data', (chunk) => { body += String(chunk) })
      request.on('end', () => {
        requests.push({ authorization: request.headers.authorization, body })
        response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
        response.end([
          `data: ${JSON.stringify({ choices: [{ delta: { content: `桌面端测试已完成：${marker}` } }] })}`,
          'data: {"choices":[{"delta":{"content":""},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":3}}',
          'data: [DONE]',
          '',
        ].join('\n\n'))
      })
    })
    await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('mock API did not bind')
    baseUrl = `http://127.0.0.1:${address.port}`
  }, 30_000)

  afterAll(async () => {
    await app?.close()
    await new Promise<void>((resolveClose) => { server?.close(() => { resolveClose() }) })
    if (home !== undefined) await rm(home, { recursive: true, force: true })
  })

  it('启动已打包 App，完成中文对话并在重启后恢复', async () => {
    expect(appExecutable).toMatch(/DeepSeek Harness Pro$/u)
    app = await launchApp()
    const page = await app.firstWindow()
    try {
      await page.waitForSelector('[class*="frame"]', { timeout: 10_000 })
    } catch (error) {
      const body = await page.locator('body').innerText().catch(() => '')
      throw new Error(`packaged App did not load WebUI: ${page.url()}\n${body}`, { cause: error })
    }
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
    const origin = new URL(page.url()).origin
    const consoleTexts: string[] = []
    page.on('console', message => consoleTexts.push(message.text()))
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))

    const workspace = join(home, 'workspace')
    await mkdir(workspace, { recursive: true })
    await page.getByRole('textbox', { name: '选择工作区' }).click()
    const dialog = page.getByRole('dialog', { name: '选择工作区目录' })
    try {
      await dialog.getByRole('heading', { name: '选择工作区目录' }).waitFor({ timeout: 10_000 })
    } catch (error) {
      const body = await page.locator('body').innerText().catch(() => '')
      const dialogs = await page.getByRole('dialog').allInnerTexts().catch(() => [])
      throw new Error(`workspace picker did not open\ndialogs=${JSON.stringify(dialogs)}\n${body}`, { cause: error })
    }
    await dialog.getByRole('button', { name: '编辑路径' }).click()
    const pathInput = dialog.getByRole('textbox', { name: '编辑路径' })
    await pathInput.fill(workspace)
    await pathInput.press('Enter')
    await dialog.getByRole('button', { name: '打开' }).click()

    const input = page.locator('textarea:enabled:not([readonly])').first()
    await input.waitFor({ timeout: 30_000 })
    await input.fill('请用中文回复，并以 DESKTOP_E2E_DONE 结尾。')
    await input.press('Enter')
    await page.getByText(marker, { exact: false }).first().waitFor({ timeout: 60_000 })

    await expect(page.content()).resolves.not.toContain(apiKey)
    expect(consoleTexts.join('\n')).not.toContain(apiKey)
    expect(errors).toEqual([])
    expect(requests.some(request => request.authorization === `Bearer ${apiKey}`)).toBe(true)

    const persistedHome = await findDshHome(home)
    const files = await readdir(persistedHome, { recursive: true })
    expect(files.length).toBeGreaterThan(0)
    expect((await stat(persistedHome)).mode & 0o777).toBe(0o700)
    const credentialsPath = join(persistedHome, '.credentials.yaml')
    expect((await stat(credentialsPath)).mode & 0o777).toBe(0o600)
    expect(await readFile(credentialsPath, 'utf8')).toContain(apiKey)
    await app.close()
    app = undefined
    await expect(fetch(origin)).rejects.toThrow()

    app = await launchApp()
    const restored = await app.firstWindow()
    await restored.waitForSelector('[class*="frame"]', { timeout: 60_000 })
    const fullAccessDialog = restored.getByRole('dialog').filter({ hasText: '确认启用 Full access？' })
    if (await fullAccessDialog.count() > 0) {
      await fullAccessDialog.getByRole('button', { name: '取消' }).click()
    }
    const savedSession = restored.locator('[role="treeitem"]').filter({ hasText: '请用中文回复，并以 DESKTOP_E2E_' }).first()
    await savedSession.waitFor({ timeout: 10_000 })
    await savedSession.click()
    try {
      await restored.getByText(marker, { exact: false }).first().waitFor({ timeout: 10_000 })
    } catch (error) {
      const body = await restored.locator('body').innerText().catch(() => '')
      throw new Error(`packaged App did not restore the conversation\n${body}`, { cause: error })
    }
  }, 180_000)

  async function launchApp(): Promise<Awaited<ReturnType<typeof electron.launch>>> {
    return await electron.launch({
      executablePath: appExecutable,
      args: [`--user-data-dir=${join(home, 'electron-user-data')}`],
      env: {
        HOME: home,
        DSH_DESKTOP_SHARED_HOME: join(home, 'shared-dsh'),
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        DEEPSEEK_BASE_URL: baseUrl,
        DSH_TELEMETRY_DISABLED: '1',
        SSH_CONNECTION: '127.0.0.1 127.0.0.1 22 50000',
        ELECTRON_ENABLE_LOGGING: '0',
      },
    })
  }
})

async function findDshHome(home: string): Promise<string> {
  const dshHome = join(home, 'shared-dsh')
  const files = await readdir(dshHome, { recursive: true }).catch(() => [])
  if (files.length === 0) throw new Error(`packaged App did not create its user data directory: ${dshHome}`)
  return dshHome
}
