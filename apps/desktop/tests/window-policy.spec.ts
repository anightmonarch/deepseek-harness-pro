import { describe, expect, it } from 'vitest'

import { classifyNavigation, secureWebPreferences } from '../src/window-policy.ts'

describe('桌面窗口安全策略', () => {
  it('使用隔离、无 Node 集成的 renderer 配置', () => {
    expect(secureWebPreferences()).toEqual({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    })
  })

  it('只允许当前回环 origin 的主 frame', () => {
    const origin = 'http://127.0.0.1:43100'
    expect(classifyNavigation(`${origin}/chat`, origin, true)).toEqual({ kind: 'allow' })
    expect(classifyNavigation('https://example.com/docs', origin, true))
      .toEqual({ kind: 'external', url: 'https://example.com/docs' })
    expect(classifyNavigation('file:///etc/passwd', origin, true)).toEqual({ kind: 'deny' })
    expect(classifyNavigation(`${origin}/iframe`, origin, false)).toEqual({ kind: 'deny' })
  })
})
