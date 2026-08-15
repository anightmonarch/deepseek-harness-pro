import { describe, expect, it } from 'vitest'

import { resolveDesktopHome, resolveDevelopmentRuntimePaths, resolveRuntimePaths } from '../src/paths.ts'

describe('桌面 runtime 路径', () => {
  it('打包态只解析 Resources 内的 Node 和 dsh', () => {
    expect(resolveRuntimePaths('/App/Contents/Resources')).toEqual({
      node: '/App/Contents/Resources/runtime/node/bin/node',
      dshBin: '/App/Contents/Resources/runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
    })
  })

  it('桌面 DSH_HOME 位于 app userData 下', () => {
    expect(resolveDesktopHome('/Users/test/Library/Application Support/DeepSeek Harness Pro'))
      .toBe('/Users/test/Library/Application Support/DeepSeek Harness Pro/dsh')
  })

  it('开发态只解析受控的 .desktop-build runtime', () => {
    expect(resolveDevelopmentRuntimePaths('/workspace/deepseek-harness-pro/.desktop-build')).toEqual({
      node: '/workspace/deepseek-harness-pro/.desktop-build/node/bin/node',
      dshBin: '/workspace/deepseek-harness-pro/.desktop-build/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
    })
  })
})
