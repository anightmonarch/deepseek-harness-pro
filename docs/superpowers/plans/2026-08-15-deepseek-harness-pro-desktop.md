# DeepSeek Harness Pro macOS 桌面端实施计划

> **供智能代理执行：** 必须使用 `subagent-driven-development`（推荐）或 `executing-plans`，逐任务执行并在每个检查点复核。所有步骤使用复选框跟踪。

**目标：** 基于官方 DeepSeek Harness 全仓构建可分发的 Apple Silicon DMG；目标 Mac 无需 Node、pnpm 或源码，首次通过 macOS“仍要打开”手动放行后，能够配置 API Key、选择工作区、完成真实对话与工具审批，并在退出后清理全部所属进程。

**架构：** Electron 只拥有窗口、安全策略和进程生命周期；固定版本的独立 Node 24 arm64 从无软链接的 dsh 生产运行目录启动官方 Web profile。构建阶段复用官方 Python SDK runtime 的 deploy、hoist 修复和软链接展开机制，先证明独立运行目录可启动，再组装、ad-hoc 签名和验证 DMG。

**技术栈：** TypeScript 6.0.3、Node.js 24.19.0 arm64、pnpm 11.7.0、Electron 43.4.0、electron-builder 26.15.3、Vitest 4.1.8、Playwright 1.62.1、Cordis、官方 dsh Web profile。

**设计依据：** [DeepSeek Harness Pro 桌面端与交互式终端 Agent Note](../../../.agents/notes/proposed/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.zh.md)。

---

## 执行约束

- 用户批准本计划后，先在当前分支只提交本计划文件；该提交的父提交必须是 `7695f51fba`。桌面实施 worktree 从计划提交创建，当前工作区内未提交的 TUI 和旧桌面原型不得带入新分支，也不得删除。
- 本计划只实现桌面端。`packages/bundle/tui`、`apps/cli/src/pro-bin.ts` 和 TUI 测试不进入任何提交。
- 所有用户可见文案以中文为主；仓库要求的英文文档只作为同步镜像。
- 不修改 `.github/`、CI/CD、`.env`、密钥或系统配置。
- 不执行 `git push`。每次提交只包含当前任务文件，并在提交前执行 `git diff --cached --check` 与敏感信息扫描。
- 测试创建的临时目录由测试在 `afterEach`/`finally` 中删除；仅允许删除测试本次创建且位于系统临时目录中的路径。构建器只允许清理仓库内 `.desktop-build/` 和 `apps/desktop/release/` 两个受控输出目录。

## 计划文件结构

| 路径 | 单一职责 |
|---|---|
| `scripts/runtime-deploy.ts` | 复用的 pnpm deploy、缺失 hoist 恢复、软链接展开与路径安全检查 |
| `scripts/runtime-deploy.spec.ts` | deploy 文件操作的独立 fixture 验证 |
| `scripts/desktop-runtime-manifest.ts` | 从 `@deepseek-ai/dsh` 计算 workspace dependency/required-peer 闭包 |
| `scripts/gen-desktop-runtime-manifest.ts` | 生成并检查桌面 runtime deploy 根清单 |
| `apps/desktop-runtime/package.json` | 生成的、只用于 `pnpm deploy` 的闭包清单 |
| `apps/desktop-runtime/runtime.json` | 桌面运行入口的唯一手写配置 |
| `apps/desktop-runtime/node.lock.json` | 固定 Node 归档地址与 SHA-256 |
| `scripts/fetch-desktop-node.ts` | 下载、校验并展开官方 Node arm64 归档 |
| `scripts/build-desktop-runtime.ts` | 构建 dsh 部署目录并执行独立启动冒烟 |
| `scripts/verify-desktop-runtime.ts` | 检查完整依赖、软链接、开发路径和 Mach-O 架构 |
| `apps/desktop/src/paths.ts` | 解析内置 Node、dsh 入口、用户数据和日志路径 |
| `apps/desktop/src/readiness.ts` | 严格解析唯一回环就绪地址 |
| `apps/desktop/src/process-tree.ts` | macOS 进程组终止与有界等待 |
| `apps/desktop/src/harness-process.ts` | dsh 子进程状态机、就绪协议和失败分类 |
| `apps/desktop/src/desktop-log.ts` | 日志脱敏、1 MiB 分卷和 5 个文件保留上限 |
| `apps/desktop/src/window-policy.ts` | BrowserWindow 隔离、导航和外链策略 |
| `apps/desktop/src/failure.ts` | 稳定错误码、脱敏诊断与本地错误页模型 |
| `apps/desktop/src/controller.ts` | 校验、启动、窗口创建、重试和退出的唯一协调者 |
| `apps/desktop/src/main.ts` | Electron 事件接线，不承载业务逻辑 |
| `apps/desktop/build/entitlements.mac.plist` | ad-hoc Electron 所需最小 entitlements |
| `apps/desktop/build/首次启动说明.html` | DMG 中可见的官方手动放行说明 |
| `apps/desktop/build/icon.icns` | 原创产品图标，不复用 DeepSeek 官方商标图形 |
| `scripts/collect-desktop-licenses.ts` | 收集 dsh runtime、Node 与项目许可证，生成可核对索引 |
| `scripts/build-desktop-release.ts` | 单路径 release 构建、DMG、哈希和来源记录 |
| `scripts/verify-desktop-artifact.ts` | codesign、DMG、SHA-256、来源记录与安装包内容检查 |
| `apps/desktop/tests/desktop.e2e.ts` | 打包 App 的 Mock 对话、审批、持久化和退出验证 |
| `apps/desktop/tests/desktop.snapshot.ts` | 真实 Electron 错误页和首屏的 keyless 快照 |
| `apps/desktop/tests/desktop-real-api.e2e.ts` | 真实 DeepSeek API 与工具调用验收 |

## 提交前统一检查

每个提交步骤先执行：

```bash
git diff --cached --check
git diff --cached --no-ext-diff | rg -n -- '-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-'
```

第二条命令预期无输出并返回 `1`；出现匹配时停止提交并报告，不能用忽略规则绕过。

### 任务 1：提交计划并创建干净桌面实施 worktree

**文件：** 无产品文件改动。

- [ ] **步骤 1：只提交已批准的实施计划**

```bash
test "$(git rev-parse HEAD)" = "7695f51fbab8ff5eaf53d064a80cf9a2cc66e86a"
git add docs/superpowers/plans/2026-08-15-deepseek-harness-pro-desktop.md
git diff --cached --name-only
git diff --cached --check
git commit -m "docs: add desktop implementation plan"
PLAN_COMMIT="$(git rev-parse HEAD)"
```

预期：暂存区只有计划文件；提交不包含当前工作区内任何旧桌面或 TUI 改动。

- [ ] **步骤 2：使用 worktree 技能创建隔离目录**

执行时先调用 `using-git-worktrees`，然后运行：

```bash
git worktree add ../deepseek-harness-pro-desktop -b codex/desktop-distribution "$PLAN_COMMIT"
```

预期：新目录 HEAD 为计划提交，`git status --short` 为空；`git diff 7695f51fba...HEAD --name-only` 只有计划文件。

- [ ] **步骤 3：核对官方 fork 关系与远程保护**

```bash
git remote -v
git merge-base --is-ancestor upstream/master HEAD
git config --get remote.upstream.pushurl
```

预期：`origin` 指向个人 fork，`upstream` 指向 `deepseek-ai/deepseek-harness`，upstream push URL 为禁用值，官方 HEAD 是当前分支祖先。

- [ ] **步骤 4：安装依赖并记录基线**

```bash
export PATH="$HOME/.n/bin:$PATH"
node --version
pnpm install --frozen-lockfile
pnpm run build
pnpm run verify-runtime-closure
```

预期：`node --version` 满足 `^22.19.0 || >=24.0.0`，根构建先生成官方 workspace 的 `lib` 和 WebUI 产物，运行时闭包验证通过；若官方基线失败，记录完整错误并先停止，不把基线故障归因于桌面代码。

### 任务 2：抽取官方 runtime deploy 通用能力

**文件：**

- 新建：`scripts/runtime-deploy.ts`
- 新建：`scripts/runtime-deploy.spec.ts`
- 修改：`scripts/build-exe-for-python-sdk.ts:244-360`

- [ ] **步骤 1：写失败测试，固定软链接展开与安全删除范围**

```text
it('把 package 软链接展开为真实目录并删除 deploy 生成的 .bin 链接', async () => {
  const fixture = await createDeployFixture()
  await materializeRuntimeLinks(fixture.nodeModules)
  expect((await lstat(fixture.packagePath)).isSymbolicLink()).toBe(false)
  await expect(lstat(fixture.binPath)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(fixture.packagePath, 'index.js'), 'utf8')).toBe('export const ok = true\n')
})

it('拒绝清理仓库根或受控目录之外的路径', () => {
  expect(() => assertGeneratedOutputPath(repoRoot, repoRoot)).toThrow('refusing to clear')
  expect(() => assertGeneratedOutputPath(repoRoot, join(repoRoot, 'notes'))).toThrow('not an allowed output')
})
```

- [ ] **步骤 2：运行测试，确认先红**

```bash
pnpm exec vitest run scripts/runtime-deploy.spec.ts --reporter=verbose
```

预期：因 `runtime-deploy.ts` 不存在而失败。

- [ ] **步骤 3：实现可复用函数**

`runtime-deploy.ts` 导出以下明确接口：

```text
export interface RuntimeDeployOptions {
  readonly repoRoot: string
  readonly deployRootPackage: string
  readonly target: string
  readonly allowedOutputRoots: readonly string[]
  readonly dryRun?: boolean
}

export function assertGeneratedOutputPath(repoRoot: string, target: string, allowed: readonly string[]): void
export async function deployWorkspaceRuntime(options: RuntimeDeployOptions): Promise<void>
export async function materializeRuntimeLinks(nodeModules: string): Promise<void>
export async function assertNoSymlinks(directory: string): Promise<void>
```

实现保留官方行为：`pnpm deploy --legacy --prod --config.node-linker=hoisted --config.auto-install-peers=false --config.link-workspace-packages=true`；展开 package 链接时排除其嵌套 `node_modules`，删除 `.bin` 链接目录，并在结束后递归拒绝任何残留软链接。

- [ ] **步骤 4：让 Python SDK 构建器调用通用函数**

`build-exe-for-python-sdk.ts` 保留目标、SEA 和 Python 同步逻辑，只把 deploy、hoist 恢复与链接展开委托给新模块。运行：

```bash
pnpm exec vitest run scripts/runtime-deploy.spec.ts --reporter=verbose
pnpm exec tsx scripts/build-exe-for-python-sdk.ts --dry-run --skip-build
```

预期：测试通过，dry-run 仍输出原有 deploy、pkg 和同步阶段。

- [ ] **步骤 5：提交**

```bash
git add scripts/runtime-deploy.ts scripts/runtime-deploy.spec.ts scripts/build-exe-for-python-sdk.ts
git commit -m "refactor: share runtime deployment staging"
```

### 任务 3：生成桌面 dsh 运行依赖闭包

**文件：**

- 新建：`scripts/desktop-runtime-manifest.ts`
- 新建：`scripts/desktop-runtime-manifest.spec.ts`
- 新建：`scripts/gen-desktop-runtime-manifest.ts`
- 新建：`apps/desktop-runtime/runtime.json`
- 生成：`apps/desktop-runtime/package.json`
- 修改：`package.json`

- [ ] **步骤 1：写失败测试，证明 required peer 被收集且 optional peer 被排除**

```text
it('递归收集 dependencies、optionalDependencies 和必需 workspace peers', () => {
  const workspace = new Map([
    ['@deepseek-ai/dsh', manifest({ dependencies: { '@deepseek-ai/web': 'workspace:^' } })],
    ['@deepseek-ai/web', manifest({ peerDependencies: { '@deepseek-ai/timeout': 'workspace:^', '@deepseek-ai/optional': 'workspace:^' }, peerDependenciesMeta: { '@deepseek-ai/optional': { optional: true } } })],
    ['@deepseek-ai/timeout', manifest({})],
    ['@deepseek-ai/optional', manifest({})],
  ])
  expect(computeWorkspaceRuntimeClosure('@deepseek-ai/dsh', workspace)).toEqual([
    '@deepseek-ai/dsh', '@deepseek-ai/timeout', '@deepseek-ai/web',
  ])
})
```

- [ ] **步骤 2：运行测试，确认先红**

```bash
pnpm exec vitest run scripts/desktop-runtime-manifest.spec.ts --reporter=verbose
```

- [ ] **步骤 3：实现闭包与确定性清单渲染**

```text
export interface WorkspaceManifest {
  readonly name?: string
  readonly dependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>
}

export function computeWorkspaceRuntimeClosure(
  entry: string,
  workspace: ReadonlyMap<string, WorkspaceManifest>,
): string[]
```

输出按 package name 排序；缺少入口或声明的必需 workspace package 时抛出包含依赖链的错误。生成的 `apps/desktop-runtime/package.json` 使用 `private: true`，并把闭包内每个 package 写为 `workspace:^` dependency。

`apps/desktop-runtime/runtime.json` 固定为：

```json
{
  "schemaVersion": 1,
  "entryPackage": "@deepseek-ai/dsh",
  "entryRelativePath": "lib/bin.js",
  "profile": "web"
}
```

构建器从该文件取得入口，不在多个脚本中重复硬编码。

- [ ] **步骤 4：增加生成与 freshness 命令**

根 `package.json` 增加：

```json
{
  "gen-desktop-runtime-manifest": "tsx scripts/gen-desktop-runtime-manifest.ts",
  "verify-desktop-runtime-manifest": "tsx scripts/gen-desktop-runtime-manifest.ts --check"
}
```

运行：

```bash
pnpm run gen-desktop-runtime-manifest
pnpm install --frozen-lockfile=false
pnpm run verify-desktop-runtime-manifest
pnpm exec vitest run scripts/desktop-runtime-manifest.spec.ts --reporter=verbose
```

预期：生成文件稳定，第二次检查无 diff，测试通过。

- [ ] **步骤 5：提交**

```bash
git add scripts/desktop-runtime-manifest.ts scripts/desktop-runtime-manifest.spec.ts scripts/gen-desktop-runtime-manifest.ts apps/desktop-runtime package.json pnpm-lock.yaml
git commit -m "build: generate desktop runtime closure"
```

### 任务 4：固定并获取官方 Node arm64

**文件：**

- 新建：`apps/desktop-runtime/node.lock.json`
- 新建：`scripts/fetch-desktop-node.ts`
- 新建：`scripts/fetch-desktop-node.spec.ts`
- 修改：`.gitignore`
- 修改：`package.json`

- [ ] **步骤 1：写入已核验的 Node 锁文件**

```json
{
  "version": "24.19.0",
  "platform": "darwin",
  "arch": "arm64",
  "archive": "node-v24.19.0-darwin-arm64.tar.gz",
  "url": "https://nodejs.org/dist/v24.19.0/node-v24.19.0-darwin-arm64.tar.gz",
  "sha256": "8294b7aa9b03997481c06babf1e8b270c859358f27da57a11509afe537ac381d"
}
```

- [ ] **步骤 2：先写 hash 与平台拒绝测试**

```text
it('拒绝 checksum 不匹配的 Node 归档', () => {
  expect(() => assertSha256(new TextEncoder().encode('wrong'), '0'.repeat(64))).toThrow('checksum mismatch')
})

it('拒绝非 darwin-arm64 锁文件', () => {
  expect(() => validateNodeLock({ ...validLock, arch: 'x64' })).toThrow('darwin-arm64')
})
```

- [ ] **步骤 3：实现下载、校验、展开和版本验证**

脚本下载到 `.desktop-build/downloads/`，SHA-256 匹配后使用系统 `tar -xzf` 并去掉归档顶层目录，最终让二进制精确位于 `.desktop-build/node/bin/node`，再运行：

```bash
.desktop-build/node/bin/node --version
file .desktop-build/node/bin/node
```

预期分别为 `v24.19.0` 和包含 `arm64` 的 Mach-O 描述。失败归档不得替换已有有效目录。

- [ ] **步骤 4：增加命令并验证**

```json
{
  "fetch-desktop-node": "tsx scripts/fetch-desktop-node.ts"
}
```

```bash
pnpm exec vitest run scripts/fetch-desktop-node.spec.ts --reporter=verbose
pnpm run fetch-desktop-node
.desktop-build/node/bin/node --version
```

- [ ] **步骤 5：提交**

```bash
git add apps/desktop-runtime/node.lock.json scripts/fetch-desktop-node.ts scripts/fetch-desktop-node.spec.ts .gitignore package.json
git commit -m "build: pin desktop Node runtime"
```

### 任务 5：构建并验证独立 dsh runtime

**文件：**

- 新建：`scripts/build-desktop-runtime.ts`
- 新建：`scripts/verify-desktop-runtime.ts`
- 新建：`scripts/verify-desktop-runtime.spec.ts`
- 修改：`package.json`

- [ ] **步骤 1：先写无软链接、开发路径和架构测试**

```text
it('报告运行目录中的第一个软链接', async () => {
  const fixture = await runtimeFixture({ symlink: true })
  await expect(verifyDesktopRuntime(fixture.root, fixture.checkout)).rejects.toThrow('symbolic link')
})

it('报告打包文本中的 checkout 绝对路径', async () => {
  const fixture = await runtimeFixture({ text: `source=${repoRoot}` })
  await expect(verifyDesktopRuntime(fixture.root, repoRoot)).rejects.toThrow('development path')
})

it('报告非 arm64 Mach-O', async () => {
  expect(parseMachOArchitectures('Mach-O 64-bit executable x86_64')).toEqual(['x86_64'])
  expect(() => assertArm64Only(['x86_64'], '/runtime/node')).toThrow('arm64')
})
```

- [ ] **步骤 2：运行测试，确认先红**

```bash
pnpm exec vitest run scripts/verify-desktop-runtime.spec.ts --reporter=verbose
```

- [ ] **步骤 3：实现构建顺序**

`build-desktop-runtime.ts` 严格执行：

```text
verify-desktop-runtime-manifest
pnpm run build
pnpm run fetch-desktop-node
pnpm --filter @deepseek-ai/dsh-desktop-runtime deploy --legacy --prod --config.node-linker=hoisted --config.auto-install-peers=false --config.link-workspace-packages=true .desktop-build/dsh
materializeRuntimeLinks(.desktop-build/dsh/node_modules)
verifyDesktopRuntime(.desktop-build/dsh, repoRoot)
执行 .desktop-build/node/bin/node .desktop-build/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js web --host 127.0.0.1 --port 0
请求首页并确认 200
发送 SIGTERM，等待退出并确认端口关闭
```

冒烟使用唯一临时 `DSH_HOME`，以该临时目录作为 cwd，禁用遥测，不读取根 `.env`。命令不得增加 `ELECTRON_RUN_AS_NODE` 或把 Electron 二进制当作 Node；这一步专门证明产品携带的独立 Node 可运行官方 dsh 入口。

- [ ] **步骤 4：增加顶层命令并执行真实冒烟**

```json
{
  "build-desktop-runtime": "tsx scripts/build-desktop-runtime.ts",
  "verify-desktop-runtime": "tsx scripts/verify-desktop-runtime.ts .desktop-build/dsh"
}
```

```bash
pnpm exec vitest run scripts/verify-desktop-runtime.spec.ts --reporter=verbose
pnpm run build-desktop-runtime
pnpm run verify-desktop-runtime
```

预期：部署目录独立启动 WebUI，结束后端口不可访问。

- [ ] **步骤 5：提交**

```bash
git add scripts/build-desktop-runtime.ts scripts/verify-desktop-runtime.ts scripts/verify-desktop-runtime.spec.ts package.json
git commit -m "build: assemble standalone desktop runtime"
```

### 任务 6：建立 Electron app 与路径边界

**文件：**

- 新建：`apps/desktop/package.json`
- 新建：`apps/desktop/tsconfig.json`
- 新建：`apps/desktop/tsdown.config.ts`
- 新建：`apps/desktop/vitest.config.ts`
- 新建：`apps/desktop/vitest.e2e.config.ts`
- 新建：`apps/desktop/src/paths.ts`
- 新建：`apps/desktop/tests/paths.spec.ts`
- 修改：`tsconfig.host.json`、`knip.json`、根 `package.json`
- 生成：`THIRD_PARTY_NOTICES.md`

- [ ] **步骤 1：先写路径测试**

```text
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
```

- [ ] **步骤 2：实现 app 配置和路径函数**

桌面 package 使用：

```json
{
  "name": "@deepseek-ai/dsh-desktop",
  "version": "0.1.0-rc.1",
  "private": true,
  "type": "module",
  "main": "lib/main.js",
  "devDependencies": {
    "@playwright/test": "1.62.1",
    "electron": "43.4.0",
    "electron-builder": "26.15.3"
  }
}
```

`resolveRuntimePaths` 不调用 `require.resolve('@deepseek-ai/dsh')`，防止开发 workspace 偷渡到产品路径。开发启动同样先要求 `.desktop-build/dsh` 存在。

- [ ] **步骤 3：接入构建和测试清单**

```bash
pnpm install --frozen-lockfile=false
pnpm run gen-third-party-notices
pnpm run verify-third-party-notices
pnpm --filter @deepseek-ai/dsh-desktop run test
pnpm --filter @deepseek-ai/dsh-desktop run typecheck
```

预期：路径测试通过，TypeScript aggregate 包含桌面 app。

- [ ] **步骤 4：提交**

```bash
git add apps/desktop/package.json apps/desktop/tsconfig.json apps/desktop/tsdown.config.ts apps/desktop/vitest.config.ts apps/desktop/vitest.e2e.config.ts apps/desktop/src/paths.ts apps/desktop/tests/paths.spec.ts tsconfig.host.json knip.json package.json pnpm-lock.yaml THIRD_PARTY_NOTICES.md
git commit -m "feat: add desktop application boundary"
```

### 任务 7：实现严格 readiness 与进程树生命周期

**文件：**

- 新建：`apps/desktop/src/readiness.ts`
- 新建：`apps/desktop/src/process-tree.ts`
- 新建：`apps/desktop/src/harness-process.ts`
- 新建：`apps/desktop/tests/readiness.spec.ts`
- 新建：`apps/desktop/tests/process-tree.spec.ts`
- 新建：`apps/desktop/tests/harness-process.spec.ts`

- [ ] **步骤 1：写 readiness 失败矩阵**

```text
it.each([
  'dsh web: http://localhost:3000',
  'dsh web: http://0.0.0.0:3000',
  'dsh web: http://127.0.0.1:3000/path',
  'dsh web: http://127.0.0.1:0',
  'prefix dsh web: http://127.0.0.1:3000',
])('拒绝非法就绪行 %s', (line) => {
  expect(() => parseReadinessLine(`${line}\n`)).toThrow('DSH_READY_INVALID')
})
```

合法格式固定为：

```text
const READY = /^dsh web: (http:\/\/127\.0\.0\.1:([1-9]\d{0,4}))$/u
```

- [ ] **步骤 2：写进程组关闭测试**

测试注入 `spawn` 与 `killProcessGroup`，先断言 command 是 `Resources/runtime/node/bin/node`，args 首项是部署目录中的 `@deepseek-ai/dsh/lib/bin.js`，环境含桌面专属 `DSH_HOME` 且不含 `ELECTRON_RUN_AS_NODE`；再覆盖正常退出、启动超时、ready 后异常退出、SIGTERM 超时转 SIGKILL、重复 stop 返回同一 Promise、第二条 readiness 失败和 stderr 64 KiB 上限。

- [ ] **步骤 3：实现进程组所有权**

macOS 启动使用 `detached: true` 建立独立进程组。终止函数只接受大于 `1` 的已记录 child pid：

```text
export function signalOwnedProcessGroup(pid: number, signal: NodeJS.Signals): void {
  if (!Number.isSafeInteger(pid) || pid <= 1) throw new Error(`invalid owned process group pid ${String(pid)}`)
  process.kill(-pid, signal)
}
```

不存在的进程组只吞掉 `ESRCH`；其他错误必须上报。

- [ ] **步骤 4：运行测试与真实子进程探针**

```bash
pnpm --filter @deepseek-ai/dsh-desktop run test -- readiness process-tree harness-process
```

预期：所有生命周期用例通过，测试结束后没有探针子进程。

- [ ] **步骤 5：提交**

```bash
git add apps/desktop/src/readiness.ts apps/desktop/src/process-tree.ts apps/desktop/src/harness-process.ts apps/desktop/tests/readiness.spec.ts apps/desktop/tests/process-tree.spec.ts apps/desktop/tests/harness-process.spec.ts
git commit -m "feat: own desktop harness process tree"
```

### 任务 8：实现窗口安全、错误页和桌面控制器

**文件：**

- 新建：`apps/desktop/src/window-policy.ts`
- 新建：`apps/desktop/src/failure.ts`
- 新建：`apps/desktop/src/desktop-log.ts`
- 新建：`apps/desktop/src/controller.ts`
- 新建：`apps/desktop/src/main.ts`
- 新建：`apps/desktop/build/failure.html`
- 新建：`apps/desktop/tests/window-policy.spec.ts`
- 新建：`apps/desktop/tests/failure.spec.ts`
- 新建：`apps/desktop/tests/desktop-log.spec.ts`
- 新建：`apps/desktop/tests/controller.spec.ts`

- [ ] **步骤 1：写安全策略和错误码测试**

```text
expect(secureWebPreferences()).toEqual({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webSecurity: true,
})

expect(classifyNavigation('http://127.0.0.1:43100/chat', 'http://127.0.0.1:43100')).toEqual({ kind: 'allow' })
expect(classifyNavigation('https://example.com/docs', 'http://127.0.0.1:43100')).toEqual({ kind: 'external', url: 'https://example.com/docs' })
expect(classifyNavigation('file:///etc/passwd', 'http://127.0.0.1:43100')).toEqual({ kind: 'deny' })
```

错误码闭集固定为 `RUNTIME_MISSING`、`RUNTIME_INVALID`、`DSH_START_FAILED`、`DSH_READY_TIMEOUT`、`DSH_READY_INVALID`、`WEBUI_LOAD_FAILED`、`DSH_EXITED`、`SHUTDOWN_TIMEOUT`。

同一组测试还要证明：`setWindowOpenHandler` 永远拒绝 Electron 新窗口，允许的外部 `https:` 链接只交给 `shell.openExternal`；`session.setPermissionRequestHandler` 拒绝摄像头、麦克风、通知、地理位置和未知权限；主 frame 离开当前 origin、`file:`、`javascript:`、自定义协议和子 frame 导航均被拒绝。

- [ ] **步骤 2：实现本地错误页模型与脱敏**

```text
export interface DesktopFailure {
  readonly code: DesktopFailureCode
  readonly summary: string
  readonly detail: string
}

export function redactDiagnostic(value: string): string {
  return value
    .replace(/(authorization:\s*bearer\s+)[^\s]+/giu, '$1[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]+\b/gu, '[REDACTED]')
}
```

错误页只显示 code 与 summary；详细信息先经过 `redactDiagnostic`，再由 `desktop-log.ts` 写入单文件最大 1 MiB、最多 5 个文件的本地日志。日志测试必须覆盖分卷、最旧文件淘汰、API Key 和 Authorization header 脱敏。错误页操作使用拦截的 `dsh-error://retry`、`dsh-error://copy`、`dsh-error://logs`、`dsh-error://quit`，不启用 preload 或 Node integration。

- [ ] **步骤 3：实现控制器状态机**

`DesktopController.start()` 顺序为校验路径、启动 Harness、创建受限窗口、加载 origin、显示窗口；`retry()` 必须先等待旧进程树关闭；`quit()` 必须在 `app.exit` 前完成关闭。控制器测试逐项注入缺失 runtime、非法 runtime、spawn 失败、ready 超时、非法/重复 ready、主页面加载失败、ready 后子进程退出和关闭超时，断言稳定错误码、窗口状态与进程清理调用。`main.ts` 只实例化控制器并转发 `whenReady`、`before-quit` 和 `window-all-closed`。

- [ ] **步骤 4：运行单元测试**

```bash
pnpm --filter @deepseek-ai/dsh-desktop run test
pnpm --filter @deepseek-ai/dsh-desktop run typecheck
```

- [ ] **步骤 5：提交**

```bash
git add apps/desktop/src apps/desktop/build/failure.html apps/desktop/tests
git commit -m "feat: secure desktop window and failures"
```

### 任务 9：配置 ad-hoc DMG、entitlements、图标和安装说明

**文件：**

- 新建：`apps/desktop/build/entitlements.mac.plist`
- 新建：`apps/desktop/build/首次启动说明.html`
- 新建：`apps/desktop/build/icon.icns`
- 新建：`scripts/collect-desktop-licenses.ts`
- 新建：`scripts/collect-desktop-licenses.spec.ts`
- 修改：`apps/desktop/package.json`

- [ ] **步骤 1：写最小 entitlements**

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
</dict></plist>
```

- [ ] **步骤 2：收集再分发许可证并写失败测试**

`collect-desktop-licenses.ts` 读取 `.desktop-build/dsh/node_modules` 中实际部署的 package manifest。仓库自有 `packages/` 与 `apps/` workspace package 由根 `LICENSE` 覆盖；`vendor/` workspace package复制各自源码目录的 `LICENSE`；每个外部 package 必须把随包提供的 `LICENSE*`、`COPYING*` 或 `NOTICE*` 复制到 ``.desktop-build/licenses/npm/${encodeURIComponent(name)}@${version}/``。脚本还复制根 `LICENSE`、根 `THIRD_PARTY_NOTICES.md` 和 Node 归档中的 `LICENSE`，并生成 `licenses.json`，逐项记录 package name、version、声明 license 和随包文件。外部或 vendored package 没有声明 license、没有许可证文件或索引重复时必须失败。

先用 fixture 测试缺失 license、重复 package/version 和路径穿越失败，再运行：

```bash
pnpm exec vitest run scripts/collect-desktop-licenses.spec.ts --reporter=verbose
pnpm run verify-third-party-notices
```

- [ ] **步骤 3：生成原创产品图标**

执行时调用 `imagegen`：1024×1024、深海军蓝圆角方形、青绿色节点与连线组成抽象字母 H、不含文字、不使用 DeepSeek 鲸鱼或官方 Logo。用户确认预览后，用 `sips` 生成 iconset 并以 `iconutil -c icns` 输出 `icon.icns`。

- [ ] **步骤 4：写中文首次启动说明**

页面只描述：拖入 Applications、首次双击、系统设置、隐私与安全性、仍要打开、输入本机密码、再次打开；明确“不执行清除 quarantine 或关闭 Gatekeeper 命令”，“App 已损坏／将损害电脑”时停止并重新校验 SHA-256。

- [ ] **步骤 5：配置 electron-builder**

关键配置固定为：

```json
{
  "appId": "io.github.anightmonarch.deepseek-harness-pro",
  "productName": "DeepSeek Harness Pro",
  "artifactName": "DeepSeek-Harness-Pro-${version}-macOS-${arch}.${ext}",
  "asar": true,
  "mac": {
    "identity": "-",
    "hardenedRuntime": true,
    "minimumSystemVersion": "13.5",
    "entitlements": "build/entitlements.mac.plist",
    "entitlementsInherit": "build/entitlements.mac.plist",
    "target": [{ "target": "dmg", "arch": ["arm64"] }]
  },
  "extraResources": [
    { "from": "../../.desktop-build/node", "to": "runtime/node" },
    { "from": "../../.desktop-build/dsh", "to": "runtime/dsh" },
    { "from": "../../.desktop-build/licenses", "to": "licenses" }
  ]
}
```

DMG contents 同时放置 App、Applications 链接和 `首次启动说明.html`。App 内必须保留 Electron Framework 自带的 `LICENSE` 与 `LICENSES.chromium.html`，构建器不得排除这些文件。

- [ ] **步骤 6：提交**

```bash
git add apps/desktop/build apps/desktop/package.json scripts/collect-desktop-licenses.ts scripts/collect-desktop-licenses.spec.ts
git commit -m "build: configure ad-hoc macOS installer"
```

### 任务 10：建立唯一 release 流水线和产物验证

**文件：**

- 新建：`scripts/build-desktop-release.ts`
- 新建：`scripts/build-desktop-release.spec.ts`
- 新建：`scripts/verify-desktop-artifact.ts`
- 新建：`scripts/verify-desktop-artifact.spec.ts`
- 修改：`package.json`

- [ ] **步骤 1：写安全输出和 provenance 测试**

```text
it('拒绝 release 输出逃离受控目录', () => {
  expect(() => resolveReleaseOutput(repoRoot, '../outside')).toThrow('controlled output')
})

it('来源记录包含可复核版本与哈希', () => {
  expect(renderProvenance(facts)).toEqual({
    schemaVersion: 1,
    productCommit: facts.productCommit,
    upstreamCommit: facts.upstreamCommit,
    desktopVersion: facts.desktopVersion,
    dshVersion: facts.dshVersion,
    nodeVersion: '24.19.0',
    electronVersion: facts.electronVersion,
    electronBuilderVersion: facts.electronBuilderVersion,
    platform: 'macos',
    arch: 'arm64',
    builtAt: facts.builtAt,
    dmgSha256: facts.dmgSha256,
  })
})
```

- [ ] **步骤 2：实现单路径流水线**

`build-desktop-release.ts` 只清理 `.desktop-build/` 与 `apps/desktop/release/`，依次运行根 build、desktop runtime、许可证收集、desktop main build、electron-builder、artifact verifier、SHA-256 与 provenance 写入。任一步非零立即停止，禁止保留“成功”标记。

- [ ] **步骤 3：实现产物检查器**

检查器执行并验证：

```bash
codesign --verify --deep --strict --verbose=2 "DeepSeek Harness Pro.app"
codesign -dv --verbose=4 "DeepSeek Harness Pro.app"
DESKTOP_VERSION="$(node -p "require('./apps/desktop/package.json').version")"
hdiutil verify "DeepSeek-Harness-Pro-${DESKTOP_VERSION}-macOS-arm64.dmg"
```

它还要断言 `Signature=adhoc`、codesign flags 含 `runtime`、`TeamIdentifier` 缺失或为 `not set` 而不是具体团队 ID、所有 Mach-O 为 arm64、DMG 内有 App 与中文说明、`licenses.json` 覆盖部署目录中每个外部 package、Node/项目/Electron/Chromium 许可证文件存在、SHA 文件与实际 hash 一致、provenance commit 可由 Git 读取。

- [ ] **步骤 4：增加顶层命令并首次构建**

```json
{
  "desktop:package:mac": "tsx scripts/build-desktop-release.ts",
  "desktop:verify:artifact": "tsx scripts/verify-desktop-artifact.ts"
}
```

```bash
pnpm exec vitest run scripts/collect-desktop-licenses.spec.ts scripts/build-desktop-release.spec.ts scripts/verify-desktop-artifact.spec.ts --reporter=verbose
pnpm run desktop:package:mac
pnpm run desktop:verify:artifact
```

- [ ] **步骤 5：提交**

```bash
git add scripts/build-desktop-release.ts scripts/build-desktop-release.spec.ts scripts/verify-desktop-artifact.ts scripts/verify-desktop-artifact.spec.ts package.json apps/desktop/package.json
git commit -m "build: produce verified desktop release"
```

### 任务 11：验证打包 App 的完整 Mock 用户旅程

**文件：**

- 新建：`apps/desktop/tests/desktop.e2e.ts`
- 新建：`apps/desktop/tests/desktop.snapshot.ts`
- 新建：`apps/desktop/tests/snapshots/desktop-first-run.expected.md`
- 新建：`apps/desktop/tests/snapshots/desktop-failure.expected.md`
- 修改：`apps/desktop/package.json`

- [ ] **步骤 1：写打包 App 首次运行测试**

测试启动 `apps/desktop/release/mac-arm64/DeepSeek Harness Pro.app`，设置独立 HOME、`DSH_HOME`、Mock base URL 和 `SSH_CONNECTION=desktop-e2e`，完成：内测声明、在 UI 输入随机 Mock API Key、选择真实临时工作区、发送中文 prompt、看到流式中文响应。断言凭据目录模式为 `0700`、凭据文件模式为 `0600`；key 只出现在该文件，不出现在 DOM、ARIA、console 或日志。

- [ ] **步骤 2：写工具允许与拒绝参数化测试**

Mock 配置固定为：

```text
const server = await startMockLlmServer({
  sequence: ['tool_call_success', 'success'],
  apiKey,
  successText: expected ? '授权允许链路完成' : '授权拒绝链路完成',
  toolName: 'bash',
  toolArguments: JSON.stringify({
    command: `printf 'approved\\n' > ${JSON.stringify(target)}`,
    description: '写入桌面端授权验证文件',
    sandbox_permissions: 'danger-full-access',
    justification: '端到端验证需要确认授权选择能控制真实命令执行。',
  }),
})
```

分别点击“允许一次”和“拒绝”，从文件系统外部断言目标文件存在或不存在。

- [ ] **步骤 3：写 Session 恢复与退出检查**

关闭并重新启动同一 App 与 `DSH_HOME`，断言上一轮中文响应仍在；退出后轮询原 origin 不可访问，并通过 pid 记录确认 Node/dsh 进程组不存在。

- [ ] **步骤 4：增加 keyless 快照**

快照捕获真实 Electron 首次进入 ARIA 和注入缺失 runtime 后的本地错误页 ARIA。快照内容规范化临时目录、端口、PID 和时间，不删除错误码或中文操作标签。

- [ ] **步骤 5：运行 packaged E2E**

```bash
pnpm --filter @deepseek-ai/dsh-desktop run test:e2e
pnpm --filter @deepseek-ai/dsh-desktop run test:snapshot
```

预期：首次运行、允许、拒绝、恢复、退出与两个快照全部通过；失败时 Playwright 截图保留在测试输出目录。

- [ ] **步骤 6：提交**

```bash
git add apps/desktop/tests apps/desktop/package.json
git commit -m "test: cover packaged desktop journeys"
```

### 任务 12：执行 quarantine 与真实 DeepSeek API 验收

**文件：**

- 新建：`apps/desktop/tests/desktop-real-api.e2e.ts`
- 新建：`apps/desktop/ACCEPTANCE.zh.md`
- 新建：`apps/desktop/ACCEPTANCE.md`
- 新建：`apps/desktop/ACCEPTANCE.i18n.yaml`
- 修改：`apps/desktop/package.json`

- [ ] **步骤 1：写真实 API 测试入口**

测试只读取进程环境中的 `DEEPSEEK_API_KEY`，不加载或修改根 `.env`。缺少 key 时普通开发检查自跳过；设置 `DSH_DESKTOP_RELEASE_ACCEPTANCE=1` 时缺少 key 必须失败。Prompt 要求模型创建 `desktop-real-api.txt`、写入唯一 nonce 并简短回复，测试从文件系统读取 nonce，并检查 Session 中存在工具调用和完成事件。

- [ ] **步骤 2：执行本机隔离验收**

```bash
DSH_DESKTOP_RELEASE_ACCEPTANCE=1 \
  pnpm --filter @deepseek-ai/dsh-desktop run test:real-api
```

测试启动 App 时显式传入 `HOME=$TEMP_HOME`、`PATH=/usr/bin:/bin:/usr/sbin:/sbin`、独立 `DSH_HOME` 和当前进程中的 `DEEPSEEK_API_KEY`；App 子进程的 PATH 不含 Homebrew、Node 或 pnpm，证明产品运行不依赖系统开发环境。测试完成后只删除本次创建的系统临时目录，不清理用户已有数据。

- [ ] **步骤 3：保留首个候选并生成最终 `0.1.0` 候选**

把已通过 Task 11 的 `DeepSeek-Harness-Pro-0.1.0-rc.1-macOS-arm64.dmg`、SHA-256 和 provenance 复制到本次验收创建的系统临时目录。把 `apps/desktop/package.json` 的版本从 `0.1.0-rc.1` 改为 `0.1.0`，重新执行：

```bash
pnpm run desktop:package:mac
pnpm run desktop:verify:artifact
```

预期：最终输出只包含 `0.1.0` 产物，临时目录保留的 rc.1 产物仍可独立校验；两个 provenance 分别记录准确版本和 SHA-256。

- [ ] **步骤 4：验证 quarantine 手动放行与覆盖升级**

本步骤开始前，单独取得用户对“写入 quarantine、向 `~/Applications` 复制 App、覆盖安装、验收后删除该测试副本”的授权。先对 rc.1 DMG 写入 quarantine 属性，挂载并拖入当前测试用户的 `~/Applications`。首次双击必须出现“无法验证开发者”类阻拦；只通过“系统设置 → 隐私与安全性 → 仍要打开”放行。完成 API Key、设置和 Session 数据后，把 `0.1.0` App 覆盖拖入同一位置，确认版本已变为 `0.1.0`，设置、凭据和 Session 保留，后续双击不需要再次放行。若任一版本出现“App 已损坏”或“将损害电脑”，本任务失败并停止；不得通过 `xattr -d` 或关闭 Gatekeeper 绕过。

- [ ] **步骤 5：执行第二环境验收**

在没有源码、Node、pnpm 和旧 `DSH_HOME` 的另一台 Apple Silicon Mac 或一次性 macOS 13.5+ VM 重复 rc.1 安装、SHA-256、DMG 挂载、拖入 Applications、手动放行、API Key 配置、真实对话、工具允许/拒绝、重启恢复、`0.1.0` 覆盖安装和退出检查。没有第二环境证据时只能标记“本机隔离验证”，不能声明“其他用户安装已验收”。

- [ ] **步骤 6：记录验收证据并提交**

`ACCEPTANCE.zh.md` 只记录日期、系统版本、硬件架构、产物 SHA-256、实际命令和通过/失败状态，不记录 API Key、prompt 全文或模型完整响应。

```bash
pnpm run verify-translation-pairing --write apps/desktop/ACCEPTANCE.md
git add apps/desktop/tests/desktop-real-api.e2e.ts apps/desktop/ACCEPTANCE.md apps/desktop/ACCEPTANCE.zh.md apps/desktop/ACCEPTANCE.i18n.yaml apps/desktop/package.json
git commit -m "test: verify real desktop release"
```

### 任务 13：补齐文档、上游同步说明和 Agent Note 状态

**文件：**

- 新建：`apps/desktop/README.md`
- 新建：`apps/desktop/README.zh.md`
- 新建：`apps/desktop/README.i18n.yaml`
- 修改：根 `README.md`、`README.zh.md` 及其配对记录
- 移动并改写：`.agents/notes/proposed/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.*` 到 `implemented/architecture/`

- [ ] **步骤 1：写中文使用与安装文档**

内容覆盖系统要求、DMG 安装、首次“仍要打开”、API Key、用户数据位置、日志位置、升级覆盖、卸载边界、ad-hoc 风险、MDM 限制、SHA-256 校验和开发构建命令。禁止声称 Developer ID 签名、公证、Intel 或 Windows App 支持。

- [ ] **步骤 2：写 upstream 同步流程**

根文档只增加高层入口；桌面 README 记录同步后必须执行：manifest freshness、runtime deploy、独立启动、package E2E、artifact 验证和原生验收。官方 runtime 行为仍链接到官方文档，不复制说明。

- [ ] **步骤 3：将已交付决策改为 implemented**

执行该移动前再次取得用户对三件套移动的明确授权。授权后分别使用 `git mv` 把 `.md`、`.zh.md`、`.i18n.yaml` 从 `proposed/architecture/` 移到 `implemented/architecture/`。状态改为 `implemented`，`Proposal` 改为 `Decision`，验收标准折入当前 `Verification`/`Consequences`；不保留实施清单和未来时态。

- [ ] **步骤 4：运行文档门禁并提交**

```bash
pnpm run verify-translation-pairing --write apps/desktop/README.md
pnpm run verify-translation-pairing --write README.md
pnpm run doc-sync
git diff --check
git add README.md README.zh.md README.i18n.yaml apps/desktop/README.md apps/desktop/README.zh.md apps/desktop/README.i18n.yaml
git add -A -- .agents/notes/proposed/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.md .agents/notes/proposed/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.zh.md .agents/notes/proposed/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.i18n.yaml .agents/notes/implemented/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.md .agents/notes/implemented/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.zh.md .agents/notes/implemented/architecture/2026-08-14-deepseek-harness-pro-desktop-and-tui.i18n.yaml
git commit -m "docs: document desktop distribution"
```

### 任务 14：最终门禁与对抗式审查

**文件：** 仅修复审查确认的问题；禁止顺手开发 TUI。

- [ ] **步骤 1：运行精确验证集**

```bash
pnpm exec vitest run scripts/runtime-deploy.spec.ts scripts/desktop-runtime-manifest.spec.ts scripts/fetch-desktop-node.spec.ts scripts/verify-desktop-runtime.spec.ts scripts/collect-desktop-licenses.spec.ts scripts/build-desktop-release.spec.ts scripts/verify-desktop-artifact.spec.ts --reporter=verbose
pnpm --filter @deepseek-ai/dsh-desktop run test
pnpm run build-desktop-runtime
pnpm run desktop:package:mac
pnpm --filter @deepseek-ai/dsh-desktop run test:e2e
pnpm --filter @deepseek-ai/dsh-desktop run test:snapshot
pnpm run desktop:verify:artifact
pnpm run build
pnpm run lint
pnpm run hygiene
pnpm run doc-sync
git diff --check
```

预期：全部通过。任何跳过的桌面核心验收必须说明原因并阻止“完整可用”结论。

- [ ] **步骤 2：运行官方回归**

```bash
pnpm run test:web:built
pnpm run test:snapshot -- -t headless
pnpm --filter @deepseek-ai/dsh exec node lib/bin.js --help
```

预期：官方 Web、headless snapshot 和已有 dsh CLI 行为不因桌面改动退化。

- [ ] **步骤 3：开启多 Agent 对抗式审查**

先调用 `dsh-code-review` 和 `requesting-code-review`。并发安排三个独立审查者：

1. 运行时与 upstream 审查：寻找漏包、软链接、动态 import、Node/原生架构和官方同步风险。
2. Electron 安全与生命周期审查：寻找 origin 绕过、导航、日志泄密、进程组误杀、退出竞态和错误页注入。
3. 发布与验收审查：寻找 ad-hoc 签名误报、公证暗示、quarantine 绕过、假干净机证据和 Mock 替代真实 API。

每条发现必须给出文件、行号、完整触发路径和严重级别；主代理逐条复现后才修改。

- [ ] **步骤 4：修复确认问题并重跑受影响门禁**

每个独立问题单独测试、提交；若发现要求改变已批准架构，停止实施并回到方案评审，不在代码中临时改方向。

- [ ] **步骤 5：最终敏感信息与范围检查**

```bash
git diff master...HEAD -- . ':(exclude)vendor/**' | rg -n -- '-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-'
git diff --name-only master...HEAD | rg '^packages/bundle/tui|^apps/cli/src/pro-bin|^\.github/'
git status --short
```

预期：两次 `rg` 均无输出；状态只包含明确交付文件或为空。未经用户许可不 push。

## 完成判定

只有以下证据同时存在，桌面端才算完成：

- 单一 DMG、SHA-256 和来源记录由同一流水线生成。
- 部署目录无软链接、无开发路径、依赖闭包完整，全部原生代码为 arm64。
- 内置 Node 在 Electron 之外启动官方 Web profile。
- 打包 App 的 Mock 首次进入、凭据、对话、工具允许/拒绝、Session 恢复和退出清理通过。
- ad-hoc codesign、DMG 和 hash 检查通过，文档明确首次手动放行。
- 真实 DeepSeek API 和第二 Apple Silicon 环境安装验收通过。
- 官方 Web/headless 回归、lint、hygiene、doc-sync 与对抗式审查通过。
- 没有 TUI、CI/CD、密钥或系统配置改动混入桌面提交。

桌面端达到以上条件后，才能为 Claude Code 风格 TUI 重新开始“方案 → 计划 → 实施”流程。
