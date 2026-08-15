# DeepSeek Harness Pro Desktop

[English](README.md) | 中文

DeepSeek Harness Pro Desktop 把官方 DeepSeek Harness Web profile 打包为面向 Apple Silicon Mac 的 Electron 应用。

## 范围

桌面应用负责 Electron 窗口、内置 dsh 子进程、启动失败处理和 macOS DMG。Agent、Session、Tool、Approval、持久化、profile 与 WebUI 行为仍由官方 workspace package 实现。

首版桌面产物面向 macOS arm64。安装包包含独立 Node 运行时和已展开的 dsh 依赖树，目标机器不需要 Node.js、pnpm、Git 或源码目录。

## 构建与验证

安装 workspace 依赖后，在仓库根目录执行：

```sh
pnpm install
pnpm run build
pnpm run desktop:package:mac
pnpm run desktop:verify:artifact
```

打包命令会把 DMG 与 SHA-256 文件写入 `apps/desktop/release/`。产物验证器会检查 arm64 App、ad-hoc 代码签名、内置 Node 与 dsh 入口、WebUI 错误页、第三方许可证文件、DMG 内容和发布来源记录。

打包后的用户旅程使用真实 App bundle 和官方 WebUI，并通过回环 Mock LLM 服务提供响应：

```sh
pnpm --filter @deepseek-ai/dsh-desktop test
pnpm --filter @deepseek-ai/dsh-desktop typecheck
pnpm --filter @deepseek-ai/dsh-desktop test:snapshot
pnpm --filter @deepseek-ai/dsh-desktop test:e2e
pnpm --filter @deepseek-ai/dsh-desktop test:e2e:real
```

普通 E2E 不保存真实 API Key。`test:e2e:real` 是一个需要操作人员显式执行的检查，没有 `DEEPSEEK_API_KEY` 时会跳过；其结果和干净机器分发结果会分别记录在[验收记录](ACCEPTANCE.md)中。

## macOS 首次启动

DMG 使用 ad-hoc 签名，没有 Developer ID 签名，也没有公证。因此下载后的副本首次启动可能被 Gatekeeper 阻止。针对本 App，请按“系统设置 → 隐私与安全性 → 仍要打开”流程操作。

不要清除 quarantine、全局关闭 Gatekeeper，或强行打开意外出现的“App 已损坏”或恶意软件警告。DMG 内的 `首次启动说明.html` 包含相同的中文指引。

## 运行时归属

Electron 主进程从 App bundle 的只读资源中启动 `dsh web`。它只接受回环就绪地址，加载官方 WebUI，并在关闭前拥有 dsh 进程树。打包路径不会回退到开发 workspace 或系统 Node 可执行文件。

应用把用户数据存放在 `~/Library/Application Support/DeepSeek Harness Pro/`。App bundle 保持只读；设置、凭据、Session 和工作区记录位于 bundle 之外，覆盖安装后仍保留。
