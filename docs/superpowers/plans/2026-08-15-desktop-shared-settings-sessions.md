# DeepSeek Harness Pro 桌面端共享设置与会话实施计划

> **给执行代理：** 必须使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans`，逐任务实施本计划。每一步使用复选框（`- [ ]`）跟踪；修改行为前必须先写失败测试。

**目标：** 让打包后的 Electron 桌面端与源码浏览器 WebUI 共享 `~/.dsh` 中的设置、凭据、会话和附件，同时通过跨进程会话租约保证同一会话同一时刻只有一个写入者，另一端仍能查看历史并显示只读状态。

**架构：** Electron 保留私有 `DSH_HOME`，通过官方 `--patch` 覆盖层把四类用户数据定向到共享目录；profile、日志和 `storages` 继续私有。JSONL 持久化后端用“每个所有者一个租约候选文件”的协议实现跨进程单写者，持久化协调器在 Session 发布前取得租约、在回滚和释放后归还；`session.history` 尾页只读报告占用状态，客户端据此锁定输入框，并在窗口聚焦或页面恢复可见时刷新列表和当前历史。

**技术栈：** TypeScript ESM、Cordis 插件/patch、Node.js `fs`/`process`、JSONL Session Persistence、Typert/RPC + Zod、React、Vitest、Playwright、Electron Builder、pnpm。

## 全局约束

- 以官方完整仓库为底座二次开发，不复制或重写官方设置、凭据、附件和会话编码实现。
- 所有方案、计划、产品提示和新增项目文档均使用中文；仓库已有双语文档继续遵守中英配对规范。
- 只共享 `settings.yaml`、`.credentials.yaml`、`sessions/`、`attachments/`；`profiles/`、`logs/`、`storages/` 和 Electron 状态保持私有。
- 不共享 `dsh-theme` 等自定义 profile 插件，不迁移或删除现有桌面私有数据。
- 同一会话同一时间只能由一个进程写；不同会话允许两端并行写。
- 只读列表、历史和附件读取不取得写租约；创建、恢复、修复或追加会话必须持有写租约。
- 租约心跳固定为 `2_000 ms`；只有心跳超过 `15_000 ms` 且 PID 明确不存在时才可回收；PID 状态无法确认时保持只读。
- 租约记录只包含随机所有者标识、PID、来源界面和更新时间，不包含设置、凭据、提示词、模型输出或附件内容。
- 不增加持续后台轮询；仅在连接成功、窗口获得焦点、页面从隐藏恢复以及用户再次尝试发送时重新检查。
- 共享目录不存在时以 `0700` 创建；凭据继续由官方 provider 按 `0600` 管理；错误和日志不得输出凭据内容。
- 覆盖层缺失、格式错误或未命中四个必要插件时启动失败，不回退到桌面私有空数据。
- 不改变会话事件格式，不提升 `SESSION_FORMAT_VERSION`。
- 不增加全局依赖；若实现中发现必须引入新依赖，停止该任务并重新做方案评估。
- 不修改 `.env`、密钥、token 或 CI/CD 配置；不读取、复制或打印用户真实凭据。
- 不执行 `git push`；每次提交前运行敏感信息扫描和 `git diff --cached --check`。
- 真实 DeepSeek API 已由用户验收，本计划不重复；另一台干净 Mac 的安装验证已明确免除。

---

## 文件职责映射

- `packages/session/session-persistence/src/index.ts`：定义稳定的写入占用状态、租约冲突错误和公共只读查询。
- `packages/session/session-persistence/src/coordinator.ts`：把租约绑定到 Session 的准备、发布、追加、回滚、释放和后端关闭生命周期。
- `packages/session/session-persistence-jsonl/src/write-lease.ts`：实现 JSONL 文件系统租约协议，不解析或修改会话日志。
- `packages/session/session-persistence-jsonl/src/index.ts`：校验租约配置，并把租约能力交给协调器和公共查询。
- `packages/bundle/web-app/cordis.patch.yml`：只为 Web profile 启用 JSONL 租约，来源固定为 `web`；桌面最终覆盖层把来源固定为 `desktop`。
- `packages/host/apiproxy/src/api/rpc.ts`、`rpc.schema.ts`：新增稳定的 `session-in-use` RPC 错误。
- `packages/host/apiproxy/src/api/sessions.ts`、`sessions.schema.ts`：让历史尾页返回 `writeAccess`，分页历史不重复返回。
- `packages/api/remotes/src/agent-lookup.ts`：把持久化层租约冲突映射为 `session-in-use`，不包装成 `internal`。
- `packages/client/runtime/src/client/sessions/session.ts`：保存当前会话的写入状态，发送冲突后立即转只读，前台刷新后可恢复。
- `packages/client/runtime/src/client/sessions/manager.ts`、`service.ts`、`contract/sessions.ts`：刷新列表和当前已打开会话。
- `packages/client/web/src/app.tsx`：安装窗口焦点和页面可见性监听，并在清理时注销。
- `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.tsx`、`locales.ts`：把占用状态渲染为中文只读输入框。
- `apps/desktop-runtime/shared-data.cordis.patch.yml`：桌面只读覆盖层，显式覆盖四类共享路径。
- `apps/desktop/src/paths.ts`、`main.ts`、`harness-process.ts`：解析并校验共享目录、传递覆盖层和来源环境。
- `apps/desktop/package.json`、`scripts/build-desktop-runtime.ts`、`scripts/verify-desktop-runtime.ts`、`scripts/verify-desktop-artifact.ts`：把覆盖层纳入运行时闭包并验证安装包。

### 任务 1：建立持久化层写租约接口和生命周期

**文件：**

- 修改：`packages/session/session-persistence/src/index.ts`
- 修改：`packages/session/session-persistence/src/coordinator.ts`
- 修改：`packages/session/session-persistence/tests/persistence.spec.ts`
- 修改：`packages/session/session-persistence/tests/coordinator-contract.ts`

**接口：**

- 产出：

```ts
export type SessionWriterSurface = 'web' | 'desktop' | 'unknown'

export type SessionWriteAccess =
  | { readonly state: 'available' }
  | { readonly state: 'in-use'; readonly owner: SessionWriterSurface }

export interface SessionWriteLease {
  readonly owner: SessionWriterSurface
  release(): void
}

export class SessionWriteLeaseConflictError extends Error {
  constructor(
    readonly sessionId: SessionId,
    readonly owner: SessionWriterSurface,
  )
}
```

- `SessionPersistence.writeAccess(id, signal?)` 默认返回 `{ state: 'available' }`，不取得租约。
- `PersistenceBackend.acquireWriteLease?(meta, signal?)` 返回 `SessionWriteLease | undefined`；未实现该 hook 的后端维持现有单进程行为。
- `SessionState` 增加可选 `writeLease`；只有 live Session 状态可以长期持有。

- [ ] **步骤 1：先写协调器失败测试**

在 `persistence.spec.ts` 的协调器用例中扩展假后端，记录 `acquireWriteLease` 和 `release`。至少新增以下行为测试：

```ts
it('acquires before publishing a prepared Session and releases after retirement', async () => {
  const release = vi.fn()
  backend.acquireWriteLease = vi.fn(async () => ({ owner: 'web', release }))
  using preparation = await coordinator.prepare(id)
  expect(backend.acquireWriteLease).toHaveBeenCalledOnce()
  const detach = ctx.sessions.enter(preparation.session)
  ctx.sessions.announce(preparation.session)
  detach()
  await vi.waitFor(() => { expect(release).toHaveBeenCalledOnce() })
})

it('releases a prepared lease when publication rolls back', async () => {
  const release = vi.fn()
  backend.acquireWriteLease = vi.fn(async () => ({ owner: 'web', release }))
  { using preparation = await coordinator.prepare(id) }
  expect(release).toHaveBeenCalledOnce()
})

it('does not acquire a write lease for inspect', async () => {
  backend.acquireWriteLease = vi.fn()
  await coordinator.inspect(id)
  expect(backend.acquireWriteLease).not.toHaveBeenCalled()
})
```

再覆盖：新 Session 发布前取得租约；获取失败不追加事件；`load()` 的崩溃修复临时取得并释放租约；公共 `append()` 在 ownerless 状态下临时取得并释放；后端关闭前释放所有残留租约；不同 Session id 独立取得租约。

- [ ] **步骤 2：运行测试确认红灯**

运行：

```bash
pnpm vitest run packages/session/session-persistence/tests/persistence.spec.ts
```

预期：编译失败，提示 `acquireWriteLease`、`SessionWriteLease` 或 `writeAccess` 尚不存在；不得通过删除断言解决。

- [ ] **步骤 3：实现最小公共接口和协调器生命周期**

在 `index.ts` 导出上述类型和错误，并给 `SessionPersistence` 增加默认只读实现：

```ts
async writeAccess(_id: SessionId, signal?: AbortSignal): Promise<SessionWriteAccess> {
  signal?.throwIfAborted()
  return { state: 'available' }
}
```

在 `coordinator.ts` 增加以下内部约束：

```ts
interface SessionState {
  meta: SessionHeader
  cursor: number
  materialized: boolean
  owner?: Session
  writeLease?: SessionWriteLease
}

private async acquireLease(meta: SessionHeader, signal?: AbortSignal): Promise<SessionWriteLease | undefined> {
  return this.backend.acquireWriteLease?.(meta, signal)
}

private releaseLease(state: SessionState): void {
  state.writeLease?.release()
  delete state.writeLease
}
```

具体调用顺序固定如下：

1. `prepare()` 在 durable revision 确认后、把 preparation 返回给 Agent 之前取得并保留租约。
2. preparation 未发布时，其同步 `release` 回调先释放租约，再把准备对象放回 ready cache；缓存本身不持有租约。
3. `attachPrepared()` 只接受仍持有租约的 reservation，并把租约随 `SessionState` 交给 live owner。
4. `onCreated()` 在任何 `createCore`、`adoptLivePrefix` 或 seed append 之前取得租约；失败时删除刚创建的内存状态并释放。
5. `retireCore()` 先 `flush()`，再在同一 session-id 串行链中解除 owner、释放租约、删除状态；flush 失败仍通过 `finally` 释放。
6. `load()` 若需要 `commitRepair`，只在修复窗口临时持有租约，修复结束立即释放，不让只读调用长期占用。
7. 公共 `append()` 发现状态没有 live owner 时临时取得租约；live write-behind 复用长期租约。
8. coordinator dispose 先停止事件接纳并排空写入，再释放剩余租约，最后调用 backend `close()`。

- [ ] **步骤 4：运行协调器和共享后端契约测试确认绿灯**

运行：

```bash
pnpm vitest run packages/session/session-persistence/tests/persistence.spec.ts packages/session/session-persistence/tests/coordinator-contract.ts
```

预期：全部通过；既有 SQLite/内存假后端未实现租约 hook 时行为不变。

- [ ] **步骤 5：提交任务 1**

```bash
git add packages/session/session-persistence/src/index.ts \
  packages/session/session-persistence/src/coordinator.ts \
  packages/session/session-persistence/tests/persistence.spec.ts \
  packages/session/session-persistence/tests/coordinator-contract.ts
git diff --cached --check
git diff --cached | rg -n -i 'api[_-]?key|token|secret|password|BEGIN [A-Z ]*PRIVATE KEY' && exit 1 || true
git commit -m "feat: add session write lease lifecycle"
```

### 任务 2：实现 JSONL 跨进程租约协议并为 Web profile 启用

**文件：**

- 新建：`packages/session/session-persistence-jsonl/src/write-lease.ts`
- 新建：`packages/session/session-persistence-jsonl/tests/write-lease.spec.ts`
- 修改：`packages/session/session-persistence-jsonl/src/index.ts`
- 修改：`packages/session/session-persistence-jsonl/tests/jsonl.spec.ts`
- 修改：`packages/bundle/web-app/cordis.patch.yml`
- 新建：`apps/cli/tests/web-session-lease-config.spec.ts`

**接口：**

- 消费：任务 1 的 `SessionWriteLease`、`SessionWriteAccess`、`SessionWriteLeaseConflictError`。
- 产出：

```ts
export interface JsonlWriteLeaseConfig {
  readonly owner: Exclude<SessionWriterSurface, 'unknown'>
  readonly heartbeatMs: number
  readonly staleAfterMs: number
}

export interface Config {
  // 既有字段保持不变
  writeLease?: JsonlWriteLeaseConfig
}
```

- 租约目录固定为每个 Session 目录下的 `.writer-leases/`；每个候选文件名由 128 位随机 hex token 加 `.json` 组成。
- 记录格式固定为：

```ts
interface LeaseRecord {
  readonly version: 1
  readonly token: string
  readonly pid: number
  readonly owner: Exclude<SessionWriterSurface, 'unknown'>
}
```

候选文件 inode 的 `mtimeMs` 是更新时间；JSON 不重复保存会随心跳变化的时间，避免内容替换与同步 release 竞争。

- [ ] **步骤 1：先写租约协议失败测试**

`write-lease.spec.ts` 使用临时目录和可注入的 `now`、`pidExists`、定时器 seam，覆盖：

```ts
it('allows one owner and reports its surface to a contender', async () => {
  const first = await acquireJsonlWriteLease(spec('web'))
  await expect(acquireJsonlWriteLease(spec('desktop'))).rejects.toMatchObject({
    sessionId,
    owner: 'web',
  })
  expect(await inspectJsonlWriteAccess(spec('desktop'))).toEqual({ state: 'in-use', owner: 'web' })
  first.release()
})

it('reclaims only when heartbeat is stale and the recorded pid is absent', async () => {
  await writeLeaseRecord({ mtimeMs: now - 15_001, pid: 404, owner: 'web' })
  pidExists.mockReturnValue(false)
  const lease = await acquireJsonlWriteLease(spec('desktop'))
  expect(lease.owner).toBe('desktop')
  lease.release()
})
```

还要覆盖：心跳刚好 `15_000 ms` 不回收；心跳更旧但 PID 存在不回收；`EPERM`/未知 PID 状态不回收；两个并发候选只有一个成功；失败候选只删除自己的 token 文件；旧 handle 不能删除新 token；2 秒心跳更新候选 inode 的 `mtimeMs`；release 停止心跳；畸形租约文件保守判定为占用；租约文件中不出现 Session 内容。

- [ ] **步骤 2：运行租约测试确认红灯**

运行：

```bash
pnpm vitest run packages/session/session-persistence-jsonl/tests/write-lease.spec.ts
```

预期：模块不存在或导出不存在。

- [ ] **步骤 3：实现候选文件租约**

`write-lease.ts` 采用以下算法，不删除或改写 `session.jsonl*`：

```ts
export async function acquireJsonlWriteLease(spec: WriteLeaseSpec): Promise<SessionWriteLease> {
  await mkdir(spec.directory, { recursive: true, mode: 0o700 })
  await pruneDefinitelyDeadCandidates(spec)
  const occupied = await firstActiveCandidate(spec)
  if (occupied !== undefined) throw conflict(spec.sessionId, occupied.owner)

  const token = randomBytes(16).toString('hex')
  const filename = join(spec.directory, `${token}.json`)
  const fd = openSync(filename, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR, 0o600)
  writeFileSync(fd, encodeRecord(spec, token))

  const winner = await firstActiveCandidate(spec)
  if (winner?.token !== token) {
    closeSync(fd)
    rmSync(filename, { force: true })
    throw conflict(spec.sessionId, winner?.owner ?? 'unknown')
  }
  return startHeartbeat(spec, token, filename, fd)
}
```

实现细节：

- `firstActiveCandidate` 对全部候选排序后判断：`Date.now() - stat.mtimeMs <= staleAfterMs` 或 `pidExists(pid) !== false` 即视为 active；无法解析、无法读取或 PID 检查抛错均保守视为 active。
- acquire 写入自己的候选后必须重新扫描；并发者因此要么看到先建立的 active 候选，要么看到双方候选并按 token 排序选出同一赢家。
- lease handle 持有候选文件 descriptor；心跳每 2 秒使用 `futimesSync` 更新同一 inode 的 mtime，不重写 JSON、不 rename、不创建新路径。
- `release()` 同步停止 timer，比较 `fstatSync(fd)` 与路径 `lstatSync(filename)` 的 `dev/ino`；只有相同才 `unlinkSync`，随后 `closeSync(fd)`。路径不存在视为已释放，其他错误上报 logger 但不得删除别人的文件。随机 token 路径不复用，旧 handle 无法命中新 owner。
- `pidExists` 使用 `process.kill(pid, 0)`：成功为 `true`，`ESRCH` 为 `false`，`EPERM` 和其他错误为 `undefined`。

- [ ] **步骤 4：接入 JSONL provider 并先写失败集成测试**

在 `jsonl.spec.ts` 新增两个独立 Cordis Context 指向同一 `root`：第一个发布并 flush 某 Session 后，第二个 `inspect()` 成功、`prepare()` 抛 `SessionWriteLeaseConflictError`；第一个 dispose 后第二个 `prepare()` 成功；两个不同 id 可同时 publish 和 append。

`Config` schema 要求 `heartbeatMs >= 1`、`staleAfterMs > heartbeatMs * 2`，且 `owner` 只允许 `web|desktop`。JSONL 类实现：

```ts
override writeAccess(id: SessionId, signal?: AbortSignal): Promise<SessionWriteAccess> {
  if (this.writeLease === undefined) return super.writeAccess(id, signal)
  return inspectJsonlWriteAccess(this.leaseSpec(id), signal)
}

acquireWriteLease(meta: SessionHeader, signal?: AbortSignal): Promise<SessionWriteLease | undefined> {
  if (this.writeLease === undefined) return Promise.resolve(undefined)
  return acquireJsonlWriteLease(this.leaseSpec(meta.id, meta.cwd), signal)
}
```

未配置 `writeLease` 时不创建 `.writer-leases`，保证其他 profile 和既有测试行为不变。

- [ ] **步骤 5：在 Web profile 配置固定参数并验证最终配置**

在 `packages/bundle/web-app/cordis.patch.yml` 完整重述 `session-persistence-jsonl` 配置，因为 Cordis patch 替换整段 config：

```yaml
- id: session-persistence-jsonl
  config:
    root: !!js dshHomePath('sessions')
    writeLease:
      owner: web
      heartbeatMs: 2000
      staleAfterMs: 15000
```

`apps/cli/tests/web-session-lease-config.spec.ts` 使用 `loadOverlayPatches` 与既有配置组合 helper，断言 Web owner 固定为 `web`，root 仍为 `$DSH_HOME/sessions`，并断言 base bundle 的同一 row 不含 `writeLease`。

- [ ] **步骤 6：运行 JSONL、配置和契约测试确认绿灯**

运行：

```bash
pnpm vitest run packages/session/session-persistence-jsonl/tests/write-lease.spec.ts \
  packages/session/session-persistence-jsonl/tests/jsonl.spec.ts \
  apps/cli/tests/web-session-lease-config.spec.ts
pnpm run verify-cordis-config
```

预期：全部通过；不含 `writeLease` 的 JSONL 测试不产生租约目录。

- [ ] **步骤 7：提交任务 2**

```bash
git add packages/session/session-persistence-jsonl packages/bundle/web-app/cordis.patch.yml
git diff --cached --check
git diff --cached | rg -n -i 'api[_-]?key|secret|password|BEGIN [A-Z ]*PRIVATE KEY' && exit 1 || true
git commit -m "feat: enforce jsonl session writer leases"
```

### 任务 3：把租约冲突和只读状态加入 RPC

**文件：**

- 修改：`packages/host/apiproxy/src/api/rpc.ts`
- 修改：`packages/host/apiproxy/src/api/rpc.schema.ts`
- 修改：`packages/host/apiproxy/src/api/sessions.ts`
- 修改：`packages/host/apiproxy/src/api/sessions.schema.ts`
- 修改：`packages/api/remotes/src/agent-lookup.ts`
- 修改：`packages/api/remotes/tests/agent-lookup.spec.ts`
- 修改：`packages/host/apiproxy/src/api-proxy.ts`
- 修改：`packages/host/apiproxy/tests/api-proxy-cold.spec.ts`
- 修改：`packages/host/apiproxy/tests/rpc-schemas.spec.ts`

**接口：**

- 消费：任务 1 的 `SessionWriteAccess` 和 `SessionWriteLeaseConflictError`。
- 产出：

```ts
interface RpcErrorDetailsMap {
  'session-in-use': { sessionId: SessionId; owner: SessionWriterSurface }
}

interface SessionHistoryValue {
  events: HistoryEntry[]
  hasMore: boolean
  projections?: SessionProjectionsBlock
  writeAccess?: SessionWriteAccess
}
```

- `writeAccess` 只随 tail page（`beforeSeq === undefined`）返回；旧分页不返回。

- [ ] **步骤 1：先写 RPC schema 和 agent lookup 失败测试**

新增断言：

```ts
expect(rpcErrorSchema.parse({
  code: 'session-in-use',
  message: '会话正在 WebUI 中使用',
  details: { sessionId: 's1', owner: 'web' },
}).code).toBe('session-in-use')
```

`agent-lookup.spec.ts` 让 `ctx.agents.resume()` 抛 `new SessionWriteLeaseConflictError(sessionId, 'desktop')`，预期 resolver 原样映射为：

```ts
{
  error: {
    code: 'session-in-use',
    message: 'session "s1" is currently writable in desktop',
    details: { sessionId, owner: 'desktop' },
  },
}
```

- [ ] **步骤 2：运行测试确认红灯**

运行：

```bash
pnpm vitest run packages/api/remotes/tests/agent-lookup.spec.ts \
  packages/host/apiproxy/tests/rpc-schemas.spec.ts
```

预期：`session-in-use` 不属于闭合错误联合，schema 分支不存在。

- [ ] **步骤 3：实现稳定错误和 history 只读状态**

在 `RpcErrorDetailsMap` 和 `rpcErrorSchema` 同时添加 `session-in-use`。在 `ApiRemoteLookupError` 增加同形分支，并在 catch 中优先判断：

```ts
if (error instanceof SessionWriteLeaseConflictError) {
  return {
    error: {
      code: 'session-in-use',
      message: `session "${error.sessionId}" is currently writable in ${error.owner}`,
      details: { sessionId: error.sessionId, owner: error.owner },
    },
  }
}
```

`session.history` 在取得 `historySourceFor` 后，只对尾页调用 `ctx.sessionPersistence.writeAccess(sessionId)`；若当前进程已有 live Session，则固定返回 `{ state: 'available' }`，避免本进程把自己的租约显示成外部占用。响应组装：

```ts
const writeAccess = beforeSeq === undefined
  ? ctx.sessions.get(sessionId) === undefined
    ? await ctx.sessionPersistence.writeAccess(sessionId)
    : { state: 'available' as const }
  : undefined

return ok(request, {
  events: page.events,
  hasMore: page.hasMore,
  ...(cut.projections === undefined ? {} : { projections: cut.projections }),
  ...(writeAccess === undefined ? {} : { writeAccess }),
})
```

history 读取租约失败时返回 `internal`，但仍不得尝试 resume 或修改日志。

- [ ] **步骤 4：补充 API 行为测试并确认绿灯**

`api-proxy-cold.spec.ts` 覆盖：冷会话尾页返回 `in-use/web` 且仍返回事件；`beforeSeq` 分页不返回 `writeAccess`；当前进程 live Session 返回 `available`；prompt/resume 冲突返回 `session-in-use` 且没有 Agent、Session 或新事件发布。

运行：

```bash
pnpm vitest run packages/api/remotes/tests/agent-lookup.spec.ts \
  packages/host/apiproxy/tests/api-proxy-cold.spec.ts \
  packages/host/apiproxy/tests/rpc-schemas.spec.ts
```

预期：全部通过。

- [ ] **步骤 5：提交任务 3**

```bash
git add packages/api/remotes packages/host/apiproxy
git diff --cached --check
git diff --cached | rg -n -i 'api[_-]?key|secret|password|BEGIN [A-Z ]*PRIVATE KEY' && exit 1 || true
git commit -m "feat: expose session writer occupancy"
```

### 任务 4：实现客户端只读会话和前台刷新

**文件：**

- 修改：`packages/client/runtime/src/client/sessions/conversation.ts`
- 修改：`packages/client/runtime/src/client/sessions/session.ts`
- 修改：`packages/client/runtime/src/client/sessions/manager.ts`
- 修改：`packages/client/runtime/src/client/sessions/service.ts`
- 修改：`packages/client/runtime/src/client/contract/sessions.ts`
- 修改：`packages/client/runtime/tests/session.client.spec.ts`
- 修改：`packages/client/runtime/tests/manager.client.spec.ts`
- 修改：`packages/client/runtime/tests/sessions-service.client.spec.ts`
- 修改：`packages/client/web/src/app.tsx`
- 修改：`packages/client/web/tests/app.client.spec.tsx`
- 修改：`packages/client/ui-conversation/src/client/skeleton/ConversationRoot.tsx`
- 修改：`packages/client/ui-conversation/src/client/locales.ts`
- 修改：`packages/client/ui-conversation/tests/skeleton.client.spec.tsx`

**接口：**

- 消费：任务 3 的 history `writeAccess` 和 `session-in-use`。
- 产出：`ConversationSnapshot.writeAccess: SessionWriteAccess`；`ISessions.refreshForeground(): Promise<void>`。

- [ ] **步骤 1：先写 Session 状态失败测试**

`session.client.spec.ts` 新增：

```ts
it('opens occupied history read-only and becomes writable after foreground refresh', async () => {
  api.sessions.history
    .mockResolvedValueOnce(history({ state: 'in-use', owner: 'web' }))
    .mockResolvedValueOnce(history({ state: 'available' }))
  await session.open()
  expect(session.getSnapshot().writeAccess).toEqual({ state: 'in-use', owner: 'web' })
  await session.refreshHistory()
  expect(session.getSnapshot().writeAccess).toEqual({ state: 'available' })
})

it('turns session-in-use prompt rejection into sticky read-only state', async () => {
  api.sessions.prompt.mockResolvedValue(rpcFailure('session-in-use', { sessionId, owner: 'desktop' }))
  await session.prompt([{ type: 'text', text: 'hello' }], 'queue')
  expect(session.getSnapshot().writeAccess).toEqual({ state: 'in-use', owner: 'desktop' })
})
```

还要断言普通 prompt 错误不改变 `writeAccess`，历史响应缺少字段时兼容为 `available`。

- [ ] **步骤 2：运行 runtime 测试确认红灯**

运行：

```bash
pnpm vitest run packages/client/runtime/tests/session.client.spec.ts \
  packages/client/runtime/tests/manager.client.spec.ts \
  packages/client/runtime/tests/sessions-service.client.spec.ts
```

预期：`writeAccess` 和 `refreshForeground` 不存在。

- [ ] **步骤 3：实现 Session 写入状态和前台刷新**

在 Session 中默认：

```ts
private writeAccess: SessionWriteAccess = { state: 'available' }
```

`doOpen`/`refreshHistory` 只从 tail history 更新该字段；`loadOlder` 不改变。prompt 返回 `session-in-use` 时在设置 `promptError` 的同一批通知中写入 `{ state:'in-use', owner }`。`refreshHistory()` 对从未打开的 Session 不发请求；已打开时复用 `resync()` 的 generation 防竞态机制。

`SessionManager.refreshForeground()` 并行执行列表刷新与当前 resident Session 的 `refreshHistory()`：

```ts
async refreshForeground(): Promise<void> {
  const current = this.selected === undefined ? undefined : this.sessions.get(this.selected)
  await Promise.all([
    this.refreshList(),
    current?.refreshHistory() ?? Promise.resolve(),
  ])
}
```

Service 和 `ISessions` 只公开这一个前台方法，不公开 manager 内部对象。

- [ ] **步骤 4：先写 Web focus/visibility 失败测试**

`app.client.spec.tsx` 使用 jsdom 派发：

```ts
window.dispatchEvent(new Event('focus'))
Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
document.dispatchEvent(new Event('visibilitychange'))
expect(sessions.refreshForeground).toHaveBeenCalledTimes(2)
```

再断言 `hidden` 不刷新、React unmount 后两个事件都不再刷新、连续 focus 与 visibility 同一 microtask 只合并成一次请求。

- [ ] **步骤 5：实现前台事件监听**

在 `app.tsx` 增加内部 `ForegroundRefresh` 组件，使用 `useEffect` 注册 `window.focus` 和 `document.visibilitychange`；仅在 `visibilityState === 'visible'` 时调度，使用一个 microtask 标志合并同一前台切换产生的两个事件，cleanup 注销监听。该组件和 `SessionDocumentTitle` 一起由 `buildRenderApp` 渲染。

- [ ] **步骤 6：实现只读输入框并写 UI 失败测试**

`ConversationRoot` 从 `useSession` 读取 `writeAccess`。优先级固定为：无 Workspace inert > Session 占用只读 > 现有 model composer block > 普通 hero/composer。只读分支传给 InputBar：

```ts
{
  disabled: true,
  placeholder: t(writeAccess.owner === 'desktop'
    ? 'session.readOnly.desktop'
    : writeAccess.owner === 'web'
      ? 'session.readOnly.web'
      : 'session.readOnly.unknown'),
}
```

中文文案：

```ts
'session.readOnly.desktop': '此会话正在桌面端使用，当前仅可查看',
'session.readOnly.web': '此会话正在浏览器 WebUI 使用，当前仅可查看',
'session.readOnly.unknown': '此会话正在另一进程使用，当前仅可查看',
```

英文配对文案用于仓库现有 locale 结构，但默认中文 locale 显示上述中文。`skeleton.client.spec.tsx` 断言 textarea disabled、占用来源提示可见、历史节点仍渲染、切回 available 后输入恢复。

- [ ] **步骤 7：运行 runtime、Web 和 UI 测试确认绿灯**

运行：

```bash
pnpm vitest run packages/client/runtime/tests/session.client.spec.ts \
  packages/client/runtime/tests/manager.client.spec.ts \
  packages/client/runtime/tests/sessions-service.client.spec.ts \
  packages/client/web/tests/app.client.spec.tsx \
  packages/client/ui-conversation/tests/skeleton.client.spec.tsx
```

预期：全部通过；无定时轮询测试或实现。

- [ ] **步骤 8：提交任务 4**

```bash
git add packages/client/runtime packages/client/web packages/client/ui-conversation
git diff --cached --check
git diff --cached | rg -n -i 'api[_-]?key|secret|password|BEGIN [A-Z ]*PRIVATE KEY' && exit 1 || true
git commit -m "feat: render occupied sessions read only"
```

### 任务 5：让 Electron 使用私有运行时 home 和共享数据覆盖层

**文件：**

- 新建：`apps/desktop-runtime/shared-data.cordis.patch.yml`
- 修改：`apps/desktop/src/paths.ts`
- 修改：`apps/desktop/src/harness-process.ts`
- 修改：`apps/desktop/src/main.ts`
- 修改：`apps/desktop/tests/paths.spec.ts`
- 修改：`apps/desktop/tests/harness-process.spec.ts`
- 修改：`apps/desktop/tests/failure.spec.ts`
- 修改：`apps/desktop/package.json`
- 修改：`scripts/build-desktop-runtime.ts`
- 修改：`scripts/verify-desktop-runtime.ts`
- 修改：`scripts/verify-desktop-artifact.ts`

**接口：**

- 产出：

```ts
export interface DesktopDataPaths {
  readonly privateHome: string
  readonly sharedHome: string
  readonly patchFile: string
}

export function resolveSharedDshHome(
  osHome: string,
  override?: string,
): string

export async function assertDesktopDataPaths(paths: DesktopDataPaths): Promise<void>
```

- 桌面专用覆盖环境名固定为 `DSH_DESKTOP_SHARED_HOME`；只由 Electron 主进程读取，不写入 `.env`。
- 子进程实际收到 `DSH_SHARED_HOME`、`DSH_SHARED_SETTINGS_FILE`、`DSH_SHARED_CREDENTIALS_FILE`、`DSH_SHARED_SESSIONS_DIR` 四个绝对路径；来源由只读覆盖层固定为 `desktop`。

- [ ] **步骤 1：先写桌面路径和启动参数失败测试**

`paths.spec.ts` 覆盖：默认共享目录为传入的 OS home 下 `.dsh`；绝对 override 正常；相对 override 拒绝；realpath 后私有/共享相同拒绝；不存在共享目录创建为 `0700`；共享路径是文件或不可读写时返回稳定中文错误。

`harness-process.spec.ts` 断言 spawn argv 精确包含：

```ts
[
  dshBin,
  'web',
  '--patch', patchFile,
  '--host', '127.0.0.1',
  '--port', '0',
]
```

并断言 env 同时保留私有 `DSH_HOME`、设置共享路径和 `desktop` 来源，不包含任何凭据值。

- [ ] **步骤 2：运行桌面单测确认红灯**

运行：

```bash
pnpm --filter @deepseek-ai/dsh-desktop test
```

预期：新路径函数和 `patchFile` option 不存在。

- [ ] **步骤 3：编写只读覆盖层**

`shared-data.cordis.patch.yml` 必须完整重述四个被替换的 config：

```yaml
- id: settings
  config:
    path: !!js process.env.DSH_SHARED_SETTINGS_FILE
    watch: true

- id: credentials
  config:
    path: !!js process.env.DSH_SHARED_CREDENTIALS_FILE
    watch: true

- id: session-persistence-jsonl
  config:
    root: !!js process.env.DSH_SHARED_SESSIONS_DIR
    writeLease:
      owner: desktop
      heartbeatMs: 2000
      staleAfterMs: 15000

- id: attachment-local
  config:
    dshHome: !!js process.env.DSH_SHARED_HOME
```

覆盖层只读取主进程已经规范化的绝对路径，不在 Loader 表达式中导入 `node:path`，也不使用 CommonJS `require`。

- [ ] **步骤 4：实现路径校验和启动接线**

`main.ts` 从 `app.getPath('home')` 计算默认共享目录，从 `process.env.DSH_DESKTOP_SHARED_HOME` 接受测试 override，规范化后创建/检查目录。`resolveRuntimePaths` 和 development 对应函数同时返回 `patchFile`；`createHarnessProcess` 强制加入 `--patch`，并在 spawn 前检查 patch 文件存在。

私有目录仍用于：

```ts
DSH_HOME: privateHome
cwd: privateHome
log directory: join(privateHome, 'logs')
HOME: userData
```

共享目录只通过四个 `DSH_SHARED_*` 路径传给覆盖层，不替换 `HOME` 或 `DSH_HOME`。

- [ ] **步骤 5：把覆盖层纳入构建闭包并写验证**

`build-desktop-runtime.ts` 把源文件复制到 `.desktop-build/dsh/shared-data.cordis.patch.yml`，使用仓库现有复制 API，不用 shell 写文件。`apps/desktop/package.json` 的 runtime/dsh `extraResources` 已复制非 node_modules 内容，应通过 artifact 测试确认该文件进入 `Contents/Resources/runtime/dsh/`。

`verify-desktop-runtime.ts` 和 `verify-desktop-artifact.ts` 新增：文件存在、非符号链接、内容包含四个 row id、没有绝对开发机路径、没有 `apiKey/token/secret` 值；运行 dump-config 后四个共享路径指向测试共享目录，而 `storages` 和 profile 根仍指向私有 home。

- [ ] **步骤 6：运行桌面单测和运行时验证确认绿灯**

运行：

```bash
pnpm --filter @deepseek-ai/dsh-desktop test
pnpm run build-desktop-runtime
pnpm run verify-desktop-runtime
```

预期：全部通过；dump-config 中恰好四类数据使用共享根。

- [ ] **步骤 7：提交任务 5**

```bash
git add apps/desktop apps/desktop-runtime/shared-data.cordis.patch.yml \
  scripts/build-desktop-runtime.ts scripts/verify-desktop-runtime.ts scripts/verify-desktop-artifact.ts
git diff --cached --check
git diff --cached | rg -n -i 'api[_-]?key|secret|password|BEGIN [A-Z ]*PRIVATE KEY' && exit 1 || true
git commit -m "feat: share desktop settings and sessions"
```

### 任务 6：增加双进程、快照和打包 Electron 验收

**文件：**

- 新建：`apps/desktop/tests/desktop-shared-data.e2e.ts`
- 修改：`apps/desktop/tests/desktop-e2e-support.ts`
- 修改：`apps/desktop/tests/desktop.snapshot.ts`
- 新建：`apps/desktop/tests/snapshots/desktop-session-read-only.expected.md`
- 修改：`apps/desktop/tests/desktop.e2e.ts`
- 修改：`apps/desktop/vitest.e2e.config.ts`
- 修改：`apps/desktop/vitest.snapshot.config.ts`

**接口：**

- 消费：任务 2 至 5 的完整功能。
- 产出：一个使用两个私有 `DSH_HOME` 和一个共享数据根的 keyless E2E，以及一个打包 Electron 首次启动验收。

- [ ] **步骤 1：先写双进程 E2E 并确认失败**

测试夹具用假设置、假凭据标识和回环 provider 初始化共享根，不复制 `~/.dsh`。启动两个 built `dsh web`：

```ts
const web = await startHarness({ privateHome: webHome, sharedHome, surface: 'web' })
const desktop = await startHarness({ privateHome: desktopHome, sharedHome, surface: 'desktop' })
```

依次验证：

1. 两端 settings API 读到同一模型设置。
2. Web 修改设置后桌面 watcher 收到相同 revision/value；桌面修改后 Web 同样更新。
3. 两端 session.list 都能看到预置会话，history 事件完全一致。
4. Web 继续会话后，桌面 history 仍成功且 `writeAccess=in-use/web`；desktop prompt 返回 `session-in-use`，共享 JSONL 文件 hash 和行数不变。
5. Web 正常关闭 Session 后桌面可继续。
6. 杀死 Web 进程，推进受控时间/等待超过 15 秒后 desktop 可接管；PID 仍存在时不得接管。
7. Web 写 session A、desktop 写 session B 同时成功。
8. 退出后不存在仍处于 active 的租约候选或 dsh 子进程。

先运行：

```bash
pnpm run build
pnpm vitest run apps/desktop/tests/desktop-shared-data.e2e.ts
```

预期：在本任务测试接线完成前失败，失败点必须是共享/租约行为而非端口或 fixture 初始化错误。

- [ ] **步骤 2：补齐测试支持并让双进程 E2E 通过**

复用 `desktop-e2e-support.ts` 的进程组清理和 readiness parser；每个 `afterEach` 都先 SIGTERM、等待退出，再 SIGKILL 兜底。测试日志只记录路径、状态码、session id 和 owner surface，凭据 value 固定替换成 `[REDACTED_SECRET]`。

运行同一命令，预期 PASS。

- [ ] **步骤 3：增加 keyless 用户可见快照**

`desktop.snapshot.ts` 组装被 Web 占用的 Session，记录：历史仍可见、输入框 disabled、中文提示“此会话正在浏览器 WebUI 使用，当前仅可查看”。快照不得包含临时目录、PID、token 或凭据。

运行：

```bash
pnpm --filter @deepseek-ai/dsh-desktop test:snapshot
```

预期：新快照通过，现有首次启动和错误快照不变。

- [ ] **步骤 4：扩展打包 Electron E2E**

`desktop.e2e.ts` 用 `DSH_DESKTOP_SHARED_HOME` 指向测试临时目录后启动打包 App，fixture 预置一项设置、一个有历史的会话和附件。断言：

- 首屏不是 0 配置/0 会话初始化页。
- 设置页显示预置模型配置。
- 会话列表和历史可打开，附件请求成功。
- 外部 Web 进程占用后，App 当前会话输入框禁用且历史仍可滚动。
- Web 释放后，重新聚焦 App，输入恢复。
- App 退出后没有子进程和 active lease。

- [ ] **步骤 5：构建 DMG 并运行打包验证**

运行：

```bash
pnpm run desktop:package:mac
pnpm run desktop:verify:artifact
pnpm --filter @deepseek-ai/dsh-desktop test:e2e
```

预期：三条命令通过；产物仍是 ad-hoc 签名 Apple Silicon DMG，文件名保持 `DeepSeek-Harness-Pro-0.1.0-rc.1-macOS-arm64.dmg`。

- [ ] **步骤 6：提交任务 6**

```bash
git add apps/desktop/tests apps/desktop/vitest.e2e.config.ts apps/desktop/vitest.snapshot.config.ts
git diff --cached --check
git diff --cached | rg -n -i 'api[_-]?key|secret|password|BEGIN [A-Z ]*PRIVATE KEY' && exit 1 || true
git commit -m "test: verify shared desktop data end to end"
```

### 任务 7：同步契约文档和 Agent Note

**文件：**

- 修改：`packages/session/session-persistence/README.md`
- 修改：`packages/session/session-persistence/README.zh.md`
- 修改：`packages/session/session-persistence/README.i18n.yaml`
- 修改：`packages/session/session-persistence-jsonl/README.md`
- 修改：`packages/session/session-persistence-jsonl/README.zh.md`
- 修改：`packages/session/session-persistence-jsonl/README.i18n.yaml`
- 修改：`apps/desktop/README.md`
- 修改：`apps/desktop/README.zh.md`
- 修改：`apps/desktop/README.i18n.yaml`
- 修改：`apps/desktop/ACCEPTANCE.md`
- 修改：`apps/desktop/ACCEPTANCE.zh.md`
- 新建：`.agents/notes/implemented/architecture/2026-08-15-desktop-shared-settings-session-leases.md`
- 新建：`.agents/notes/implemented/architecture/2026-08-15-desktop-shared-settings-session-leases.zh.md`
- 新建：`.agents/notes/implemented/architecture/2026-08-15-desktop-shared-settings-session-leases.i18n.yaml`

**接口：**

- 文档必须明确：共享/私有目录表、租约获取和释放时点、15 秒+PID 双条件、只读 history、不支持旧 WebUI 并发写、回滚方式。

- [ ] **步骤 1：先更新中文文档，再写严格对应英文和 i18n 配对**

中文 README 给用户的启动说明必须包含：

```text
桌面端默认共享 ~/.dsh/settings.yaml、.credentials.yaml、sessions/ 和 attachments/。
同一会话被另一端使用时仍可查看历史，但输入区只读；关闭占用端后重新聚焦即可恢复。
桌面端自己的 profiles、logs 和 storages 不参与共享。
```

验收文档把“真实 API 已验收”和“干净 Mac 安装免验”标为用户已确认边界，不伪造新的测试结果。

- [ ] **步骤 2：编写 Agent Note**

Agent Note 记录以下永久工程决定：

- 为什么不共享整个 `DSH_HOME`。
- 为什么租约位于 JSONL 后端能力、生命周期由 coordinator 持有。
- 为什么使用每 owner 独立候选文件，避免 compare-delete/ABA 删除新 owner 租约。
- 为什么 history 报告占用但不 acquire。
- 为什么本阶段只在 foreground refresh，不做轮询。
- 哪些路径和兼容性明确不承诺。

- [ ] **步骤 3：运行文档门禁**

运行：

```bash
pnpm run doc-sync
```

预期：全部文档门禁通过，中英配对数量一致，没有孤立 Agent Note。

- [ ] **步骤 4：提交任务 7**

```bash
git add packages/session/session-persistence/README* \
  packages/session/session-persistence-jsonl/README* \
  apps/desktop/README* apps/desktop/ACCEPTANCE* \
  .agents/notes/implemented/architecture/2026-08-15-desktop-shared-settings-session-leases*
git diff --cached --check
git diff --cached | rg -n -i 'api[_-]?key|secret|password|BEGIN [A-Z ]*PRIVATE KEY' && exit 1 || true
git commit -m "docs: explain desktop shared session ownership"
```

### 任务 8：总体验证、清理旧 profile 链接并生成最终安装包

**文件：**

- 仅在验证发现本计划引入的缺陷时修改对应文件；不得借本任务扩大功能范围。
- 构建产物：`apps/desktop/release/DeepSeek-Harness-Pro-0.1.0-rc.1-macOS-arm64.dmg`

- [ ] **步骤 1：运行所有聚焦验证**

```bash
pnpm vitest run packages/session/session-persistence/tests/persistence.spec.ts \
  packages/session/session-persistence/tests/coordinator-contract.ts \
  packages/session/session-persistence-jsonl/tests/write-lease.spec.ts \
  packages/session/session-persistence-jsonl/tests/jsonl.spec.ts \
  packages/api/remotes/tests/agent-lookup.spec.ts \
  packages/host/apiproxy/tests/api-proxy-cold.spec.ts \
  packages/host/apiproxy/tests/rpc-schemas.spec.ts \
  packages/client/runtime/tests/session.client.spec.ts \
  packages/client/runtime/tests/manager.client.spec.ts \
  packages/client/runtime/tests/sessions-service.client.spec.ts \
  packages/client/web/tests/app.client.spec.tsx \
  packages/client/ui-conversation/tests/skeleton.client.spec.tsx
pnpm --filter @deepseek-ai/dsh-desktop test
pnpm --filter @deepseek-ai/dsh-desktop test:snapshot
```

预期：全部通过。

- [ ] **步骤 2：运行类型、lint、构建和配置门禁**

```bash
pnpm run typecheck
pnpm run lint
pnpm run build
pnpm run verify-cordis-config
pnpm run verify-runtime-closure
pnpm run doc-sync
```

预期：全部通过。`pnpm run hygiene` 仍已知会被与本改动无关的既有 `rescope-vendor:check` 基线阻断，因此运行其余直接相关子门禁并把该基线单独报告，不把它写成新功能失败。

- [ ] **步骤 3：从当前源码启动一次 WebUI 修复 profile fallback**

先只检查不删除：

```bash
find ~/.dsh/profiles/node_modules -type l ! -exec test -e {} \; -print
```

然后使用当前仓库源码启动一次：

```bash
pnpm dsh web --host 127.0.0.1 --port 0
```

看到 `dsh web:` readiness 后正常 SIGTERM。再次运行上面的 `find`，预期不再有指向已删除 `dist-v5` 的符号链接；若仍存在，只报告具体链接并停止，不手工删除用户 profile。

- [ ] **步骤 4：执行双进程和打包 App 验收**

```bash
pnpm vitest run apps/desktop/tests/desktop-shared-data.e2e.ts
pnpm run desktop:package:mac
pnpm run desktop:verify:artifact
pnpm --filter @deepseek-ai/dsh-desktop test:e2e
```

预期：共享设置、共享会话、单写者、只读历史、前台恢复和退出清理全部通过。

- [ ] **步骤 5：记录最终产物证据**

```bash
shasum -a 256 apps/desktop/release/DeepSeek-Harness-Pro-0.1.0-rc.1-macOS-arm64.dmg
codesign --verify --deep --strict --verbose=2 \
  'apps/desktop/release/mac-arm64/DeepSeek Harness Pro.app'
spctl --assess --type execute --verbose=4 \
  'apps/desktop/release/mac-arm64/DeepSeek Harness Pro.app' || true
```

记录 DMG 绝对路径、SHA-256、文件大小、ad-hoc `codesign` 结果，以及 `spctl` 因未加入 Apple Developer Program 可能阻拦的事实。不得声称已公证或无 Gatekeeper 提示。

- [ ] **步骤 6：最终敏感信息和工作树检查**

```bash
git diff --check
git status --short --branch
git log --oneline --decorate -8
git diff HEAD~7..HEAD -- . ':!pnpm-lock.yaml' | \
  rg -n -i 'sk-[A-Za-z0-9_-]{16,}|api[_-]?key\s*[:=]\s*[^$<{[]|BEGIN [A-Z ]*PRIVATE KEY|password\s*[:=]' \
  && exit 1 || true
```

预期：无敏感信息；只保留本计划相关提交和可解释构建产物。若存在用户未提交改动，不清理、不覆盖，单独报告。

- [ ] **步骤 7：处理最终验证结果**

若步骤 1 至 6 没有产生源码改动，不创建空提交。若发现本计划引入的问题，返回对应的任务 1 至 7，在该任务的聚焦测试下先复现、修复并重新运行；只暂存该任务文件清单中实际修改的文件，再执行该任务已经列出的 diff、敏感信息和提交步骤。

## 完成定义

- 打包 App 首次启动直接读取现有 WebUI 设置、凭据引用、会话和附件，不出现桌面私有空数据假象。
- WebUI 与 App 的设置修改通过现有 watcher 双向可见。
- 两端可同时查看同一会话；只有取得租约的一端可发送、执行命令或追加事件。
- 被占用端显示来源明确的中文只读提示，历史仍可打开；释放后重新聚焦可恢复输入。
- 崩溃租约只有在 `>15_000 ms` 且 PID 明确不存在时回收；不同 Session 可并行。
- profile、日志、storages 和主题插件没有被共享。
- App 退出后无残留 dsh 子进程或 active lease。
- 最终 DMG 通过 runtime closure、artifact、Electron E2E、聚焦单测、typecheck、lint、build、配置和文档门禁。
- 未修改会话格式、`.env`、密钥、CI/CD；未执行 push；未伪造干净 Mac 或真实 API 的新验收结果。
