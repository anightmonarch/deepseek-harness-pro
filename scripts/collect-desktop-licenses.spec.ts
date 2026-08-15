import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { afterEach, describe, expect, it } from 'vitest'

import { collectDesktopLicenses, licenseDestination } from './collect-desktop-licenses.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('桌面许可证收集', () => {
  it('复制外部依赖许可证并生成索引', async () => {
    const root = await fixture()
    await addPackage(root, 'left-pad', {
      version: '1.3.0',
      license: 'WTFPL',
      files: { LICENSE: 'left-pad terms\n' },
    })

    await collectDesktopLicenses({
      repoRoot: root,
      dshNodeModules: join(root, 'runtime', 'node_modules'),
      nodeRoot: join(root, 'runtime', 'node'),
      outputRoot: join(root, 'runtime', 'licenses'),
    })

    const destination = join(root, 'runtime', 'licenses', 'npm', licenseDestination('left-pad', '1.3.0'))
    expect(await readFile(join(destination, 'LICENSE'), 'utf8')).toBe('left-pad terms\n')
    expect(JSON.parse(await readFile(join(root, 'runtime', 'licenses', 'licenses.json'), 'utf8')))
      .toMatchObject({ packages: [{ name: 'left-pad', version: '1.3.0', license: 'WTFPL', files: ['LICENSE'] }] })
  })

  it('外部依赖缺少许可证文件时失败', async () => {
    const root = await fixture()
    await addPackage(root, 'missing-license', { version: '1.0.0', license: 'MIT' })

    await expect(collectDesktopLicenses({
      repoRoot: root,
      dshNodeModules: join(root, 'runtime', 'node_modules'),
      nodeRoot: join(root, 'runtime', 'node'),
      outputRoot: join(root, 'runtime', 'licenses'),
    })).rejects.toThrow('missing license file')
  })

  it('相同名称和版本被发现两次时失败', async () => {
    const root = await fixture()
    await addPackage(root, 'duplicate-package', {
      version: '1.0.0',
      license: 'MIT',
      files: { LICENSE: 'terms\n' },
      nested: true,
    })
    await addPackage(root, 'duplicate-package', {
      version: '1.0.0',
      license: 'MIT',
      files: { LICENSE: 'terms\n' },
      directory: join(root, 'runtime', 'node_modules', 'holder', 'node_modules', 'duplicate-package'),
    })

    await expect(collectDesktopLicenses({
      repoRoot: root,
      dshNodeModules: join(root, 'runtime', 'node_modules'),
      nodeRoot: join(root, 'runtime', 'node'),
      outputRoot: join(root, 'runtime', 'licenses'),
    })).rejects.toThrow('duplicate package')
  })

  it('拒绝把包名编码路径写出 npm 许可证目录', () => {
    expect(() => licenseDestination('../outside', '1.0.0')).toThrow('invalid npm package name')
    expect(() => licenseDestination('@scope/name', '../outside')).toThrow('invalid package version')
  })
})

async function fixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-desktop-licenses-'))
  roots.push(root)
  await mkdir(join(root, 'runtime', 'node_modules'), { recursive: true })
  await mkdir(join(root, 'runtime', 'node'), { recursive: true })
  await writeFile(join(root, 'LICENSE'), 'project terms\n')
  await writeFile(join(root, 'THIRD_PARTY_NOTICES.md'), 'notices\n')
  await writeFile(join(root, 'runtime', 'node', 'LICENSE'), 'node terms\n')
  return root
}

async function addPackage(
  root: string,
  name: string,
  options: {
    version: string
    license: string
    files?: Record<string, string>
    nested?: boolean
    directory?: string
  },
): Promise<void> {
  const directory = options.directory ?? join(root, 'runtime', 'node_modules', name)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version: options.version, license: options.license }))
  for (const [file, content] of Object.entries(options.files ?? {})) await writeFile(join(directory, file), content)
  if (options.nested) {
    await mkdir(join(root, 'runtime', 'node_modules', 'holder', 'node_modules'), { recursive: true })
    await writeFile(join(root, 'runtime', 'node_modules', 'holder', 'package.json'), JSON.stringify({ name: 'holder', version: '1.0.0', license: 'MIT' }))
  }
}
