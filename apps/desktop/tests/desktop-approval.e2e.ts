import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { _electron as electron } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  connectPackagedWorkspace,
  launchPackagedApp,
  preparePackagedPage,
} from './desktop-e2e-support.ts'

const apiKey = 'desktop-approval-e2e-key'
const successMarker = 'DESKTOP_APPROVAL_DONE'
const outputFile = 'desktop-approval-result.txt'
type MockRequest = {
  max_tokens?: number
  tools?: Array<{ function?: { name?: string } }>
  messages?: Array<{ role?: string }>
}

describe('打包桌面 App 工具审批用户旅程', () => {
  let server: Server
  let baseUrl: string
  let home: string
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined
  let normalRequest = 0
  const requestSummaries: Array<{ maxTokens?: number; toolNames: string[]; messageRoles: string[] }> = []

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-desktop-approval-e2e-'))
    server = createServer((request, response) => {
      let body = ''
      request.setEncoding('utf8')
      request.on('data', (chunk) => { body += String(chunk) })
      request.on('end', () => {
        let parsed: MockRequest
        try {
          parsed = JSON.parse(body) as MockRequest
        } catch {
          response.writeHead(400, { 'content-type': 'application/json' })
          response.end('{}')
          return
        }
        const summary: { maxTokens?: number; toolNames: string[]; messageRoles: string[] } = {
          toolNames: parsed.tools?.map(tool => tool.function?.name ?? '') ?? [],
          messageRoles: parsed.messages?.map(message => message.role ?? '') ?? [],
        }
        if (parsed.max_tokens !== undefined) summary.maxTokens = parsed.max_tokens
        requestSummaries.push(summary)
        if (parsed.max_tokens !== 64) normalRequest += 1
        const responseBody = parsed.max_tokens === 64
          ? textResponse('desktop title')
          : normalRequest === 1 || normalRequest === 2 || normalRequest === 4 || normalRequest === 5
            ? toolResponse(normalRequest, normalRequest === 2 || normalRequest === 5)
            : textResponse(`工具审批测试完成：${successMarker}`)
        response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
        response.end(responseBody)
      })
    })
    await new Promise<void>((resolveListen) => { server.listen(0, '127.0.0.1', resolveListen) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('approval mock API did not bind')
    baseUrl = `http://127.0.0.1:${address.port}`
  }, 30_000)

  afterAll(async () => {
    await app?.close()
    await new Promise<void>((resolveClose) => { server?.close(() => { resolveClose() }) })
    if (home !== undefined) await rm(home, { recursive: true, force: true })
  })

  it('拒绝工具调用不写文件，允许一次后写入文件', async () => {
    app = await launchPackagedApp(home, baseUrl)
    const page = await app.firstWindow()
    await preparePackagedPage(page, apiKey)
    const workspace = await connectPackagedWorkspace(page, home)

    const access = page.locator('button[aria-label^="访问模式"]').first()
    await access.click()
    await page.getByRole('menuitem', { name: 'Read Only' }).click()
    await expect.poll(() => access.getAttribute('aria-label')).toBe('访问模式，当前：Read Only')

    const input = page.locator('textarea:enabled:not([readonly])').first()
    await input.fill('请执行一次需要审批的工具调用。')
    await input.press('Enter')
    const firstApproval = page.locator('[data-approval-key]')
    try {
      await firstApproval.waitFor({ timeout: 60_000 })
    } catch (error) {
      const body = await page.locator('body').innerText().catch(() => '')
      throw new Error(`approval panel did not open; requests=${JSON.stringify(requestSummaries)}\n${body}`, { cause: error })
    }
    await firstApproval.getByRole('button', { name: '拒绝' }).click()
    await expect.poll(() => firstApproval.count()).toBe(0)
    await page.getByRole('paragraph').filter({ hasText: successMarker }).last().waitFor({ timeout: 60_000 })
    await expect(stat(join(workspace, outputFile))).rejects.toMatchObject({ code: 'ENOENT' })

    await input.fill('请再次执行同一个需要审批的工具调用。')
    await input.press('Enter')
    const secondApproval = page.locator('[data-approval-key]')
    await secondApproval.waitFor({ timeout: 60_000 })
    await secondApproval.getByRole('button', { name: '允许一次' }).click()
    await expect.poll(() => secondApproval.count()).toBe(0)
    await page.getByRole('paragraph').filter({ hasText: successMarker }).last().waitFor({ timeout: 60_000 })
    expect(await readFile(join(workspace, outputFile), 'utf8')).toBe('allowed-once\n')
    expect(normalRequest).toBe(6)
  }, 240_000)
})

function textResponse(text: string): string {
  return [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`,
    'data: {"choices":[{"delta":{"content":""},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":3}}',
    'data: [DONE]',
    '',
  ].join('\n\n')
}

function toolResponse(attempt: number, escalate: boolean): string {
  const command = `printf 'allowed-once\\n' > ${outputFile}`
  const argumentsValue = {
    command,
    description: '写入桌面审批测试文件',
    ...escalate ? {
      sandbox_permissions: 'workspace-write',
      justification: '需要写入工作区审批测试文件',
    } : {},
  }
  return [
    `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: `desktop-approval-${attempt}`, type: 'function', function: { name: 'bash', arguments: JSON.stringify(argumentsValue) } }] } }] })}`,
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}',
    'data: [DONE]',
    '',
  ].join('\n\n')
}
