import { describe, expect, it } from 'vitest'

import { computeWorkspaceRuntimeClosure, type WorkspaceManifest } from './desktop-runtime-manifest.ts'

function manifest(partial: WorkspaceManifest = {}): WorkspaceManifest {
  return partial
}

describe('desktop runtime workspace closure', () => {
  it('递归收集 dependencies、optionalDependencies 和必需 workspace peers，并排除 optional peer', () => {
    const workspace = new Map<string, WorkspaceManifest>([
      ['@deepseek-ai/dsh', manifest({ dependencies: { '@deepseek-ai/web': 'workspace:^' } })],
      ['@deepseek-ai/web', manifest({
        peerDependencies: {
          '@deepseek-ai/timeout': 'workspace:^',
          '@deepseek-ai/optional': 'workspace:^',
        },
        peerDependenciesMeta: { '@deepseek-ai/optional': { optional: true } },
      })],
      ['@deepseek-ai/timeout', manifest()],
      ['@deepseek-ai/optional', manifest()],
    ])

    expect(computeWorkspaceRuntimeClosure('@deepseek-ai/dsh', workspace)).toEqual([
      '@deepseek-ai/dsh',
      '@deepseek-ai/timeout',
      '@deepseek-ai/web',
    ])
  })

  it('缺少必需 workspace package 时报告完整依赖链', () => {
    const workspace = new Map<string, WorkspaceManifest>([
      ['@deepseek-ai/dsh', manifest({ dependencies: { '@deepseek-ai/web': 'workspace:^' } })],
      ['@deepseek-ai/web', manifest({ peerDependencies: { '@deepseek-ai/timeout': 'workspace:^' } })],
    ])

    expect(() => computeWorkspaceRuntimeClosure('@deepseek-ai/dsh', workspace))
      .toThrow('@deepseek-ai/dsh -> @deepseek-ai/web -> @deepseek-ai/timeout')
  })

  it('入口 package 缺失时立即失败', () => {
    expect(() => computeWorkspaceRuntimeClosure('@deepseek-ai/dsh', new Map()))
      .toThrow('entry package @deepseek-ai/dsh is missing')
  })
})
