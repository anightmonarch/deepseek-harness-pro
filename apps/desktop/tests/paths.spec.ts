import { describe, expect, it } from 'vitest'

import { resolveDesktopDataPaths, resolveDesktopHome, resolveDevelopmentRuntimePaths, resolveRuntimePaths } from '../src/paths.ts'

describe('桌面 runtime 路径', () => {
  it('打包态只解析 Resources 内的 Node 和 dsh', () => {
    expect(resolveRuntimePaths('/App/Contents/Resources')).toEqual({
      node: '/App/Contents/Resources/runtime/node/bin/node',
      dshBin: '/App/Contents/Resources/runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js',
      patchFile: '/App/Contents/Resources/runtime/dsh/shared-data.cordis.patch.yml',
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
      patchFile: '/workspace/deepseek-harness-pro/.desktop-build/dsh/shared-data.cordis.patch.yml',
    })
  })

  it('为桌面进程隔离私有 home，同时解析共享数据目录和 patch', () => {
    expect(resolveDesktopDataPaths('/Users/test', '/Users/test/Library/Application Support/DeepSeek Harness Pro'))
      .toEqual({
        privateHome: '/Users/test/Library/Application Support/DeepSeek Harness Pro/dsh',
        sharedHome: '/Users/test/.dsh',
        settingsFile: '/Users/test/.dsh/settings.yaml',
        credentialsFile: '/Users/test/.dsh/.credentials.yaml',
        sessionsDir: '/Users/test/.dsh/sessions',
        patchFile: '/Users/test/Library/Application Support/DeepSeek Harness Pro/dsh/shared-data.cordis.patch.yml',
      })
  })

  it('接受测试用共享目录并拒绝相对路径', () => {
    expect(resolveDesktopDataPaths('/Users/test', '/tmp/app', '/tmp/shared')).toMatchObject({
      sharedHome: '/tmp/shared',
      settingsFile: '/tmp/shared/settings.yaml',
    })
    expect(() => resolveDesktopDataPaths('/Users/test', '/tmp/app', 'relative')).toThrow('absolute')
  })
})
