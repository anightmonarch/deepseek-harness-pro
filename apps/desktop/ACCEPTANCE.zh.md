# DeepSeek Harness Pro Desktop 验收记录

[English](ACCEPTANCE.md) | 中文

## 范围

本记录覆盖基于官方 DeepSeek Harness workspace、产品 commit `b344585b5fd6b64b1c5b8dbe12c55214a171e628` 构建的 Apple Silicon macOS 桌面产物。

## 本机隔离验收

| 项目 | 结果 | 证据 |
|---|---|---|
| 官方 workspace 构建 | 通过 | 使用 Node `v22.22.2` 执行 `pnpm run build` |
| 独立 dsh 运行时 | 通过 | `build-desktop-runtime` 在 Electron 外启动 Web profile |
| arm64 DMG 打包 | 通过 | `pnpm run desktop:package:mac` |
| App 签名与产物内容 | 通过 | `pnpm run desktop:verify:artifact` 与 `codesign --verify --deep --strict` |
| 中文对话与工作区选择 | 通过 | 回环 Mock provider 驱动的打包 Electron E2E |
| 凭据脱敏与文件权限 | 通过 | Mock E2E 检查 `0700` home 与 `0600` 凭据文件 |
| 工具审批拒绝与一次性允许 | 通过 | 打包 Electron E2E 检查真实 sandbox escalation 流程与文件效果 |
| 重启后的 Session 恢复 | 通过 | 打包 Electron E2E |
| App 进程与回环服务关闭 | 通过 | 打包 Electron E2E 在退出后检查 origin |
| 无 key UI 文案 | 通过 | `pnpm --filter @deepseek-ai/dsh-desktop test:snapshot` |

## 产物

- DMG：`DeepSeek-Harness-Pro-0.1.0-rc.1-macOS-arm64.dmg`
- SHA-256：`fef6315053b8d0531a372089ac9e3cebda5ee90792d93a8065bd9a1a00bab4b0`
- 主机：Apple Silicon arm64，macOS `26.3.2`（`25D2150`）
- 签名：ad-hoc 与 Hardened Runtime；没有 Developer ID 身份，也没有公证

## 未执行项目

- `pnpm --filter @deepseek-ai/dsh-desktop test:e2e:real` 因当前环境没有配置 `DEEPSEEK_API_KEY` 而跳过。该命令可供操作人员执行真实 provider 检查，禁止提交 key。
- quarantine、DMG 挂载、拖入 Applications、首次“仍要打开”、覆盖安装和卸载未执行。这些操作需要单独授权的可丢弃安装目标；本记录不声称已完成干净机器或其他用户安装验收。
- 完整 `pnpm run hygiene` 仍被桌面改动之外的既有 `rescope-vendor:check` 残留阻断；与桌面 package 相关的后续 hygiene 检查通过。
