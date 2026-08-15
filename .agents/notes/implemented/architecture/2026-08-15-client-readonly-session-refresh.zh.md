# Agent Note: 客户端只读 Session 与前台刷新

Status: implemented

[English](2026-08-15-client-readonly-session-refresh.md) | 中文

## 问题

RPC 可以报告另一端持有 Session 写入租约，但浏览器客户端仍要在阻止 prompt 的同时保留历史展示。标签页进入后台期间租约所有权可能变化，因此过期的只读判断不能永久保留。

## 决定

客户端 Session snapshot 携带 `writeAccess`，为兼容旧响应默认使用 `available`。尾页 history 更新该状态，旧分页不更新。收到 `session-in-use` 的 prompt 拒绝后，Session 立即变为只读。已打开的 Session 提供 `refreshHistory()`，sessions 公共服务提供 `refreshForeground()`，并行刷新列表和当前 resident Session 尾页。Web 根组件监听 `focus` 与可见的 `visibilitychange`，在一个 microtask 中合并同一前台切换事件，并在卸载时移除两个监听器。不使用轮询。

ConversationRoot 的优先级是：无工作区 inert 状态优先，其次是占用只读状态，再次是现有模型阻止状态。被占用的 Session 仍保留 transcript，并显示带来源的本地化 placeholder，同时禁用 composer。

## 考虑过的替代方案

**周期性轮询租约。** 不予采用，因为它增加后台流量和 timer 生命周期，却没有改善前台判断；下一次交互或前台切换即可刷新尾页。

**隐藏被占用的历史。** 不予采用，因为双端必须能够读取共享 Session，即使同一时间只有一端可以写入。

**只根据 prompt 错误让 UI 推断所有权。** 不予采用，因为用户可能直接打开已被占用的 Session 而不发送 prompt；尾页返回的是初始权威状态。

## 后果

后台 Web 标签页在另一端退出后无需重载即可恢复可写状态，同一切换中的 focus 与 visibility 事件只触发一次刷新。缺少可选字段的旧 fake client 默认保持可写。客户端仍不承诺可见期间持续推送跨进程变化；它在明确的前台边界和冲突响应后刷新。
