# Agent Note: DeepSeek Harness Pro 桌面端与交互式终端

Status: proposed

[English](2026-08-14-deepseek-harness-pro-desktop-and-tui.md) | 中文

## 问题

DeepSeek Harness 已提供完整 Agent 运行时、浏览器界面、profile 启动器和一次性 headless 模式，但缺少可安装的 macOS 桌面应用，也缺少类似 Claude Code 的持续交互式终端。DeepSeek Harness Pro 必须以官方完整 monorepo 和 Git 历史为底座二开，不能把官方运行时降为外部依赖后从零重建产品仓库。

## 提案

DeepSeek Harness Pro 保留官方仓库的包结构、运行时语义和 `dsh` 命令，并以增量 package、app 和 profile 扩展两种产品形态。官方远程作为只读 `upstream`，产品分支只维护桌面端、TUI、品牌入口和必要的 monorepo 注册改动；上游同步以测试通过为接受条件，不复制或改写 Agent、Session、Tool、Approval、持久化与 Web UI。

### 产品标识

- 仓库与项目名为 `deepseek-harness-pro`。
- 桌面产品名为 `DeepSeek Harness Pro`。
- 新终端命令为 `dsh-pro`；官方 `dsh` 命令及其现有参数保持兼容。
- `dsh-pro` 无参数时启动 TUI，`dsh --profile tui` 提供同一运行入口。

### 源码拓扑

- `packages/bundle/tui` 新增 `@deepseek-ai/dsh-tui` bundle，复用官方 base profile 的 Agent、Session、模型、工具、审批、命令、权限与持久化服务。
- `apps/desktop` 新增 Electron 主进程、官方 Web 子进程生命周期、安全窗口策略与安装包配置。
- `apps/cli` 只增加 `dsh-pro` bin、TUI profile 模板和必要依赖，不改变现有 `dsh` 行为。
- 根 TypeScript aggregate、workspace 门禁、依赖许可和构建配置只增加新 package/app 的注册项。

### 桌面端

Electron 主进程以子进程启动同一 checkout 构建出的 `dsh web --host 127.0.0.1 --port 0`，解析官方就绪地址后加载原有 Web UI。窗口禁用 Node integration，启用 context isolation 与 sandbox，只允许当前回环 origin 导航；外部 HTTPS 链接交给系统浏览器，其他新窗口、权限和协议全部拒绝。

桌面应用拥有该 `dsh web` 进程及其后代。普通退出先发起有界优雅关闭，超时后只终止本应用拥有的进程树；启动失败显示本地静态中文错误页，不展示密钥、完整环境或无限日志。本版生成并验收 macOS arm64 DMG；macOS x64 只在获得原生运行证据后声明支持，Windows Desktop 不进入本版实现范围。

### 交互式终端

TUI 是 base profile 上的 Cordis function plugin，不经功能不完整的外部 JSON-RPC 重建控制面。它通过公开服务创建或恢复 Agent，使用 Session 历史快照与实时 `session/event` 按 `seq` 合并 transcript，通过官方 command registry 执行 Slash Command，并直接处理 approval waterfall 与 user-questions provider。

Ink `5.2.1` 与仓库现有 React 18 组合，避免升级浏览器端 React。终端支持流式 Assistant/Reasoning、工具调用与结果、允许或拒绝审批、用户问题、`/help`、`/clear`、`/compact`、`/model`、`/exit`、Ctrl+C 中断、会话恢复和当前目录工作区。未知 Slash Command 明确失败，绝不作为 prompt 发送给模型；关闭时先取消活动工作、等待 idle、flush Session、释放 Agent，再恢复终端状态。

### 上游同步

官方代码保留 `upstream` 远程和原始提交历史。产品代码不修改 `agent-loop`，不引入官方 package 的 `src/*` 发布路径依赖，并把自有实现集中在新增目录。每次同步上游后必须通过 TUI、Desktop、官方 Web/headless 回归和原生平台验收；冲突按实际文件和语义解决，禁止用整块覆盖保留产品改动。

### 实施计划

1. 先更新仓库规则与品牌入口，记录 fork 专属 package/app、`dsh-pro` 和上游同步约束，不改运行时行为。
2. 以测试驱动新增 TUI 的本地事件模型、Session 无漏无重订阅、审批/问题延迟应答、终端 reducer 和 Ink 组件，再组合 `@deepseek-ai/dsh-tui` bundle。
3. 在 `apps/cli` 增加 TUI profile 模板和 `dsh-pro` bin，使用伪终端验证流式输出、工具、审批、中断、命令、退出与恢复。
4. 以测试驱动新增 Electron 就绪行解析、子进程生命周期、导航策略、错误页和主进程组合，再配置 macOS DMG 打包。
5. 使用官方无密钥 mock LLM 驱动真实 Harness，分别完成 CLI 与 Desktop 的文件修改允许/拒绝端到端场景，并验证退出后无所属子进程残留。
6. 在本机完成 macOS arm64 Desktop 与 CLI 的构建、启动和完整端到端验收。macOS x64 与 Windows Desktop 不作为本版完成条件；新增或修改 CI/CD 工作流前另行取得用户授权。

## 曾考虑的替代方案

**外置伴生仓库。** 该方案把官方 Harness 当作 npm 运行时，只新增 Desktop 和 TUI 适配层，代码更少但不满足“以官方全仓 fork 二开”的仓库继承要求，也无法直接复用和同步完整源码。

**直接 fork 并重写现有 Web 与 CLI。** 该方案会复制已经稳定工作的产品面，扩大与上游冲突范围，并产生两套 Agent 交互语义；新增 app、bundle 和 bin 可以达到同一目标而不改已有入口。

**TUI 走外部 JSON-RPC。** 当前协议不能独立覆盖完整取消、关闭和服务端人机交互控制；进程内 plugin 可以直接使用官方公开服务，并与 Web 使用同一运行时语义。

**升级 React 19 并使用最新 Ink。** 这会迫使浏览器端大量 package 同步升级，只为终端依赖付出仓库级风险；Ink 5 已覆盖当前需求并兼容 React 18。

## 验收标准

- Git 历史包含官方 HEAD，`upstream` 可只读同步，产品改动位于独立开发分支。
- `dsh` 现有 Web、headless、plugin 与 profile 行为保持通过；`dsh-pro` 和 `dsh --profile tui` 启动同一 TUI。
- TUI 使用真实官方 Agent/Session/Tool/Approval/Command 服务完成持续会话、工具审批允许/拒绝、Slash Command、中断和恢复。
- Electron 加载仓库构建出的原有 Web UI，限制在动态回环 origin，退出后没有本应用拥有的 Harness 子进程残留。
- macOS arm64 Desktop 产物和安装后的 CLI 均通过启动与无密钥完整文件编辑端到端测试。
- README 和验收报告明确区分本机已验证、原生 Runner 已验证、仅构建和未验收状态。

## 风险

官方仓库处于预发布阶段，上游 package、profile 与事件类型可能发生破坏性变化，因此 fork 同步仍需要人工适配和完整回归。Electron 打包必须携带 Web 前端产物、CLI 运行依赖与原生模块，ASAR 和 pnpm symlink 处理错误会造成开发态可用而安装包失败。TUI 的审批与用户问题是异步生命周期，取消、退出或请求失效时必须先清除 pending 状态再完成 Promise，避免晚到回答、终端卡死或静默批准。本版没有 Windows Desktop 运行证据，文档和发布物不得暗示已经支持 Windows App。
