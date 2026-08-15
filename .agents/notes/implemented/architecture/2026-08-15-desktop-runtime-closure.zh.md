# Agent Note: 打包桌面端保持 Electron 与 dsh 运行时闭包分离

Status: implemented

[English](2026-08-15-desktop-runtime-closure.md) | 中文

## 问题

Electron 入口是 ESM 模块，而官方 dsh 启动器和 Electron 自身 loader 含有 CommonJS 假设。打包 App 也不能依赖 workspace 软链接、开发目录相对路径下的 WebUI 文件或 Electron-builder 的隐式依赖复制。因此，开发环境可以启动不代表离开仓库后的 DMG 可以启动。

## 决策

桌面端主进程保持 ESM 入口，并通过 `fileURLToPath(import.meta.url)` 解析自身目录。Electron package 保持在 tsdown bundle 外部，使 Electron 使用受支持的运行时入口，而不是在 ESM package 内加载被捆绑的 CommonJS loader。

发布构建把独立 Node 与 dsh 资源放入 App bundle。它显式复制已部署的 dsh 依赖树，包括 `node_modules`，并把打包后的错误页复制到稳定的 `Resources/ui/failure.html` 路径。打包主进程只解析这些资源路径，不使用 `__dirname`、开发 workspace 或系统 Node 可执行文件。

产物验证器会检查内置 Node 可执行文件、dsh 启动器入口、错误页、许可证文件、DMG 内容、代码签名一致性和发布来源记录。打包 Electron E2E 启动真实 arm64 App，通过回环 Mock provider 操作官方 WebUI，验证脱敏界面诊断、用户数据权限、退出时关闭 App origin、重新启动后的 Session 恢复，并驱动官方 Read Only 审批流程。另有独立的可选真实 provider 流程；没有 API key 时会跳过。

## 曾考虑的替代方案

**在打包主进程中使用 `__dirname`。** 否决，因为打包入口是 ESM，Node 不会在其中定义 CommonJS 全局变量。ESM URL 转换同时适用于源码和打包执行，不需要改变 package 模块类型。

**把 Electron 打进主进程输出。** 否决，因为这会把 Electron 的 CommonJS loader 嵌入 ESM 应用，可能产生已观察到的 `__dirname is not defined` 错误。保持 Electron 外部依赖可以让 Electron 运行时提供其支持的模块边界。

**把已部署的 dsh 目录作为一个 extra resource 复制。** 否决，因为 Electron-builder 复制源码根目录时可能遗漏嵌套 `node_modules`。构建分别声明已部署目录和其中的 `node_modules`，并验证最终产物中的启动器入口。

**按源码模块路径解析错误页。** 否决，因为打包后错误页不在 JavaScript 目录中。应用在打包模式使用明确的只读资源路径，在开发模式使用源码构建路径。

## 后果

DMG 包含更大的自包含运行时，官方 dsh 依赖图变化时必须重新构建。产物验证更严格：缺少运行时入口或错误页会直接失败，不会允许空白或误导性的启动错误。provenance 只要仍能从本地 Git refs 读取构建时的 product commit 即可，因此后续只改文档的提交不会使产物失效。确定性的 E2E 使用 Mock provider；真实 provider 和干净机器上的 Gatekeeper 验收仍是独立的操作人员检查，本地测试不暗示这些检查已经完成。
