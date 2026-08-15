import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  connectPackagedWorkspace,
  launchPackagedApp,
  preparePackagedPage,
} from './desktop-e2e-support.ts'

const apiKey = process.env.DEEPSEEK_API_KEY

describe.skipIf(apiKey === undefined || apiKey === '')('打包桌面 App 真实 DeepSeek API 用户旅程', () => {
  let home: string
  let app: Awaited<ReturnType<typeof import('@playwright/test')._electron.launch>> | undefined

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-desktop-real-api-e2e-'))
  })

  afterAll(async () => {
    await app?.close()
    if (home !== undefined) await rm(home, { recursive: true, force: true })
  })

  it('完成中文真实对话并在工作区执行受控文件写入', async () => {
    if (apiKey === undefined || apiKey === '') throw new Error('real desktop e2e requires DEEPSEEK_API_KEY')
    const baseUrl = process.env.DEEPSEEK_BASE_URL
    app = await launchPackagedApp(home, baseUrl)
    const page = await app.firstWindow()
    await preparePackagedPage(page, apiKey)
    const workspace = await connectPackagedWorkspace(page, home)
    const input = page.locator('textarea:enabled:not([readonly])').first()
    await input.fill('请在工作区创建 real-api-e2e.txt，内容为 REAL_API_TOOL_DONE，然后用中文回复 REAL_API_E2E_DONE。')
    await input.press('Enter')
    await page.getByRole('paragraph').filter({ hasText: 'REAL_API_E2E_DONE' }).last().waitFor({ timeout: 180_000 })
    expect(await readFile(join(workspace, 'real-api-e2e.txt'), 'utf8')).toContain('REAL_API_TOOL_DONE')
    const dshHome = join(home, 'electron-user-data', 'dsh')
    expect((await readdir(dshHome, { recursive: true })).length).toBeGreaterThan(0)
    await expect(page.content()).resolves.not.toContain(apiKey)
  }, 300_000)
})
