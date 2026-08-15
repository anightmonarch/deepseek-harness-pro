# Agent Note：冷启动历史的持久化注入

状态：已实现

[English](2026-08-15-cold-history-persistence-injection.md) | 中文

## 问题

打包桌面端重启后可以列出持久化会话，但读取历史失败，因为 API proxy 读取了 `ctx.sessionPersistence`，却没有在 Cordis 注入列表声明该服务。在线会话不走冷启动持久化分支，因此掩盖了这个缺陷。

## 决策

在 API proxy 现有会话服务旁声明 `sessionPersistence`。保留历史处理器对缺少持久化服务的可选写入状态回退；正常 Web 和桌面 profile 都提供该服务。

打包 E2E 使用临时共享 home、官方 textarea 工作区入口，并等待异步挂载的首次启动弹层消失。这些检查覆盖相同的用户路径，不读取开发机真实的 `~/.dsh`。

## 结果

桌面端重启后可以读取共享 JSONL 历史，不再降级为 internal error。API proxy 的依赖声明现在与其冷读取行为一致。
