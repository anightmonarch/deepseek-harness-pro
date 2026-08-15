# Agent Note: DeepSeek Harness Pro 桌面端与交互式终端

Status: proposed

[English](2026-08-14-deepseek-harness-pro-desktop-and-tui.md) | 中文

## 问题

DeepSeek Harness 已提供完整 Agent 运行时、浏览器界面、profile 启动器和一次性 headless 模式，但缺少可安装的 macOS 桌面应用。开发仓库中的 WebUI 可以运行，不等于离开 workspace 后仍能安装：pnpm 软链接、peer 依赖、原生模块、Node 版本和可写用户目录都必须成为安装包的显式组成。DeepSeek Harness Pro 必须以官方完整 monorepo 和 Git 历史为底座二开，不能把官方运行时降为外部依赖后从零重建产品仓库。

## 提案

DeepSeek Harness Pro 保留官方仓库的包结构、运行时语义和 `dsh` 命令，以增量 Electron app 包装官方 Web profile。官方远程作为只读 `upstream`，产品分支只维护桌面壳、通用部署构建器、品牌入口和必要的 monorepo 注册改动；上游同步以运行时闭包和产品验收通过为接受条件，不复制或改写 Agent、Session、Tool、Approval、持久化与 WebUI。交互式终端仍是产品目标，但在桌面端安装包通过完整验收前不进入设计或实现。

### 产品标识

- 仓库与项目名为 `deepseek-harness-pro`。
- 桌面产品名为 `DeepSeek Harness Pro`。
- 首版只支持 Apple Silicon 与 macOS 13.5 及以上，不生成 Intel、Universal、Windows 或 Linux 桌面产物。
- 桌面版本独立递增，同时在构建来源记录中保存内置 dsh 版本与 upstream commit。

### 源码拓扑

- `apps/desktop` 拥有 Electron 主进程、官方 Web 子进程生命周期、安全窗口策略、错误界面和 DMG 配置。
- 通用部署构建器复用官方 Python SDK runtime 的 `pnpm deploy`、hoist 修复和软链接展开机制，为桌面端生成独立 dsh 运行目录。
- 根 TypeScript aggregate、workspace 检查、依赖许可和构建配置只增加桌面 app 与通用构建器所需注册。
- 官方 package 的 Agent、Session、Tool、Approval、持久化、profile 与 WebUI 源码保持唯一实现。

### 安装包组成

构建阶段先生成官方 package 与 WebUI 产物，再从 `@deepseek-ai/dsh` 递归计算生产依赖与必需 peer 依赖。部署目录把 workspace 软链接替换为真实文件，拒绝残留软链接、开发机绝对路径、缺失 package、错误架构原生模块和未构建 WebUI。进入 Electron 打包前，固定版本的官方 Node 24 arm64 二进制必须直接从该目录启动 `dsh web` 并完成首页冒烟。

Electron App 的只读 Resources 携带独立 Node 和独立 dsh 运行目录。目标 Mac 不需要 Node、npm、pnpm、Git checkout 或全局 CLI，运行时也不得回退到开发 workspace 或系统 Node。

### 启动与生命周期

Electron 主进程使用内置 Node 启动 `dsh web --host 127.0.0.1 --port 0`。它只接受唯一、完整且精确指向 `127.0.0.1` 随机端口的就绪地址，随后创建窗口并加载原有 WebUI。窗口启用 sandbox 与 context isolation、禁用 Node integration 和 preload，只允许当前回环 origin；外部 HTTP/HTTPS 链接交给系统浏览器，其他导航、协议、权限和新窗口全部拒绝。

桌面应用拥有 dsh 及其全部后代。正常退出与任何启动失败都先请求有界优雅关闭，超时后终止该进程树，并在销毁窗口前确认子进程退出；端口关闭属于端到端验收，不以窗口消失代替。

### 用户数据与凭据

桌面版把 `DSH_HOME` 固定到 `~/Library/Application Support/DeepSeek Harness Pro/` 下的独立目录，安装包保持只读，覆盖安装不改用户设置、凭据、Session 与工作区记录。首版不与未来 TUI 隐式共用该目录，避免不同内置插件版本互相改写 profile 依赖链接。

API Key 通过官方 Models 页面和 credentials capability 写入仅属主可访问的 `0700` 目录与 `0600` 文件。错误界面、日志与构建来源记录不得包含密钥值、完整环境、请求正文或完整模型响应。该文件权限不隔离同 UID 工具进程；OS Keychain provider 属于后续独立安全增强。

### 错误处理

启动按运行时校验、dsh 启动、就绪等待、WebUI 加载、运行、关闭六个状态推进。每个失败只有一个稳定错误码、中文摘要、重试、复制脱敏诊断、打开日志目录和退出操作；完整堆栈只进入有界本地日志。失败处理与正常退出共用进程树清理路径，不能展示空白窗口后继续运行。

### 无 Developer ID 分发

首版 DMG 使用 electron-builder 显式 ad-hoc 签名、Hardened Runtime，以及 Electron 所需的 JIT 与 library-validation entitlements。`codesign --verify --deep --strict` 必须证明 App 和嵌套二进制一致，但产物没有 Apple Team ID，不上传公证，也不生成 Staple 票据。

带 quarantine 下载的 App 首次双击预计被 Gatekeeper 阻止。DMG 内的中文安装说明只引导用户在“系统设置 → 隐私与安全性”中点击“仍要打开”，不得建议清除 quarantine、全局关闭 Gatekeeper 或绕过“App 已损坏”“将损害电脑”等非预期安全提示。受 MDM 管理且禁止手动放行的 Mac 不在首版支持范围。

### 发布产物

每个发布只从一个干净输出目录产生 DMG、SHA-256 文件和 `release-provenance.json`。来源记录包含产品 commit、upstream commit、桌面与 dsh 版本、Node、Electron、electron-builder、目标架构、构建时间和 DMG SHA-256；不得从多个带序号目录中人工挑选产物。

### 上游同步

官方代码保留 `upstream` 远程和原始提交历史。产品代码不修改 `agent-loop`，不引入官方 package 的 `src/*` 发布路径依赖，并把自有实现集中在新增 app 与通用构建器。每次同步 upstream 后必须重新生成依赖闭包，运行官方 Web/headless 回归、部署目录冒烟、Electron 自动化和原生安装验收；冲突按实际文件与语义解决，禁止整块覆盖任一侧。

## 曾考虑的替代方案

**外置伴生仓库。** 该方案把官方 Harness 当作 npm 运行时，只新增 Desktop 和 TUI 适配层，代码更少但不满足“以官方全仓 fork 二开”的仓库继承要求，也无法直接复用和同步完整源码。

**使用 Electron 内置 Node。** 安装包较小，但 Electron 的 Node 与标准 Node 不完全等价，官方 Loader 依赖已经要求额外内部开关才能运行。独立 Node 保持官方 CLI 的进程与模块语义，并把版本漂移变成构建时校验。

**在 Electron 主进程内导入 dsh。** 单进程减少一个子进程，但把 Electron、Cordis plugin tree 和 Web 服务生命周期耦合，偏离官方入口并扩大 upstream 适配范围。

**保留 workspace 软链接或只配置 ASAR unpack。** 这些做法仍依赖开发仓库目录或由打包器猜测依赖，不能证明 peer 依赖和动态 Loader import 完整；部署目录必须在 Electron 之外独立运行。

**完全跳过签名。** electron-builder 在没有证书时默认跳过签名，容易留下不完整的嵌套代码签名。显式 ad-hoc 签名不能建立发布者身份，但可以校验 App 内部一致性并固定所需 entitlements。

**Developer ID 签名与 Apple 公证。** 该路径提供无阻拦启动和可验证发布者身份，但需要加入 Apple Developer Program；首版接受官方“仍要打开”流程，不把签名公证伪装为已完成。

**同时开发 TUI。** 两个产品面共享底层但拥有独立交互与验收矩阵；并行实现会让桌面打包根因与终端行为相互干扰。TUI 在桌面端完成后单独设计、计划和实施。

## 验收标准

- Git 历史包含官方 HEAD，`upstream` 可读取但不可推送，产品改动位于独立开发分支。
- 部署目录的运行依赖完整、没有软链接与开发机绝对路径，所有 Node、Electron、`.node` 模块和辅助程序均为 macOS arm64。
- 内置 Node 可以在 Electron 之外启动部署后的 Web profile、提供首页并正常关闭。
- 打包 App 使用真实官方 WebUI 完成首次进入、API Key 配置、工作区选择、中文对话、工具允许与拒绝、Session 重启恢复和退出清理。
- 缺失运行时、非法就绪地址、启动超时、WebUI 加载失败和后端异常退出分别产生稳定错误码、脱敏诊断且无残留进程。
- ad-hoc App 通过严格 codesign 一致性检查，DMG 通过文件系统与 SHA-256 校验，构建来源记录与产物一致。
- 带 quarantine 的 DMG 在无 Node、pnpm、源码和旧用户数据的 macOS 13.5+ Apple Silicon Mac 上按官方“仍要打开”流程启动；后续双击无需重复放行。
- 真实 DeepSeek API 完成中文流式响应和受控工具调用，Mock 端到端测试同时保持可重复。
- 覆盖安装下一桌面版本后设置、凭据与 Session 保留；验收报告不把 ad-hoc 包描述为 Developer ID 签名或 Apple 公证产物。

## 风险

ad-hoc 签名不能证明发布者身份，也不提供 Apple 恶意软件扫描；用户必须信任下载来源和 SHA-256，并承担手动放行风险。企业 MDM 可以禁止该操作，因此“其他用户可安装”不包含受管设备。官方仓库处于预发布阶段，package、profile 与动态 Loader import 可能变化，依赖闭包检查只能尽早暴露变化，不能消除人工适配。原生模块可能在延迟功能路径才加载，安装验收必须覆盖工具与子进程而非只打开首页。文件型凭据阻止其他 OS 用户读取，但不隔离同 UID 的模型工具进程；首版明确保留该官方限制。
